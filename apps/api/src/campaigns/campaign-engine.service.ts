import { type CampaignVariable, type DbHandle, orm, type Tx, withTenant } from '@bm/db';
import {
  classifyMetaError,
  type MetaClient,
  MetaNetworkError,
  type SendMessageResult,
} from '@bm/meta-client';
import { decryptSecret, type KeyProvider, maskPhone } from '@bm/shared';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { StandbyService } from '../assets/standby.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DB, KEY_PROVIDER, META_CLIENT } from '../core/tokens';
import { settleCampaign } from './campaign-billing';
import { CampaignsService, effectiveLimit } from './campaigns.service';
import { pace, TIME_ZONE } from './pacing';
import {
  analyzeTemplate,
  resolveParams,
  type TemplateAnalysis,
  type TemplateParams,
} from './render';

const { sql } = orm;

/** Tentativas por destinatário para erros transitórios. */
const MAX_ATTEMPTS = 5;
/** `sending` mais velho que isso = processo caiu no meio da chamada: não sabemos se a Meta aceitou. */
const STALE_SENDING = '2 minutes';
/** Limite de pares da Meta: 1 mensagem a cada 6 s para o mesmo usuário (docs/10 §5). */
const PAIR_GAP = '6 seconds';
/** Portão de qualidade (docs/02 §6.1): pausa se falhar mais que isso, a partir de MIN_SAMPLE envios. */
const FAIL_RATE = 0.1;
const MIN_SAMPLE = 50;
const CONCURRENCY = 10;
/**
 * Erros do próprio número (docs/10 §6): numa operação com vários números, pausam só a parte dele
 * (D-24: sem substituto automático); com um número só, pausam a campanha.
 */
const NUMBER_LEVEL = new Set([131037, 131045, 131048]);

interface Tpl {
  name: string;
  language: string;
  analysis: TemplateAnalysis;
}

interface Ctx {
  tenantId: string;
  campaignId: string;
  phoneNumberId: string;
  displayPhone: string;
  /** Mais de um número ativo: erro do número pausa só ele. */
  multi: boolean;
  portfolioId: string;
  limit: number | null;
  metaPhoneId: string;
  token: string;
  wabaId: string;
  /** Conexão usada neste ciclo (a que cai, se o token falhar). */
  connectionId: string;
  appSecret?: string;
  templates: { a: Tpl; b?: Tpl };
  variables: Record<string, CampaignVariable>;
  templateParams: TemplateParams;
}

interface Claimed {
  id: number;
  contactId: string;
  phone: string;
  phoneHash: Buffer;
  name: string | null;
  attributes: Record<string, unknown> | null;
  attempts: number;
  variant: 'a' | 'b';
}

type Outcome =
  | { kind: 'more' | 'idle' | 'waiting_capacity' | 'done' | 'stop' }
  | { kind: 'wait'; until: Date };

/** Resultado de um erro no envio: seguir, parar o número ou parar a campanha. */
/** 'switch': a conexão trocou para a reserva; encerra o ciclo e continua no próximo. */
type Halt = false | 'number' | 'switch' | 'campaign';

/**
 * Motor de envio (docs/02-arquitetura.md §4.2, §5, §6; F1): a cada ciclo, para cada campanha em
 * andamento, respeita agendamento e ritmo (janela, teto diário, ondas), e para cada número ativo
 * da operação reserva destinatários dentro do limite de 24 h do portfolio (lock por portfolio),
 * envia e trata o resultado pelo catálogo de erros. Idempotência: o destinatário vira `sending`
 * antes da chamada; se o processo cair, vira `uncertain` (nunca reenviado sozinho). Ao concluir,
 * acerta a carteira (cobra o aceito, devolve a reserva).
 */
@Injectable()
export class CampaignEngine implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('CampaignEngine');
  private timer?: NodeJS.Timeout;
  private running?: Promise<unknown>;
  private stopped = false;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(META_CLIENT) private readonly meta: MetaClient,
    private readonly campaigns: CampaignsService,
    private readonly standby: StandbyService,
  ) {}

  onApplicationBootstrap() {
    if (!this.config.CAMPAIGN_ENGINE_ENABLED) return;
    const tick = () => {
      if (this.stopped) return;
      this.running = this.tick()
        .catch((err) => this.logger.error(`falha no ciclo: ${(err as Error).message}`))
        .finally(() => {
          if (!this.stopped) this.timer = setTimeout(tick, this.config.CAMPAIGN_ENGINE_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, this.config.CAMPAIGN_ENGINE_INTERVAL_MS);
  }

  async onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  /** Um ciclo: cada campanha elegível avança um lote. Devolve quantas campanhas rodaram. */
  async tick(): Promise<number> {
    const due = [
      ...(await this.handle.db.execute<{ campaign_id: string; tenant_id: string }>(sql`
        update campaign_dispatch d set lease_until = now() + interval '1 minute'
         where d.campaign_id in (
           select campaign_id from campaign_dispatch
            where next_run_at <= now() and (lease_until is null or lease_until < now())
            order by next_run_at limit 50
            for update skip locked)
        returning d.campaign_id, d.tenant_id`)),
    ];
    for (const d of due) {
      if (this.stopped) break;
      let outcome: Outcome;
      try {
        outcome = await this.step(d.tenant_id, d.campaign_id);
      } catch (err) {
        this.logger.error(`campanha ${d.campaign_id}: ${(err as Error).message}`);
        outcome = { kind: 'idle' };
      }
      if (outcome.kind === 'done' || outcome.kind === 'stop') {
        await this.handle.db.execute(
          sql`delete from campaign_dispatch where campaign_id = ${d.campaign_id}`,
        );
        continue;
      }
      const next =
        outcome.kind === 'wait'
          ? sql`${outcome.until.toISOString()}::timestamptz`
          : sql`now() + make_interval(secs => ${
              outcome.kind === 'more' ? 0 : outcome.kind === 'waiting_capacity' ? 60 : 2
            })`;
      await this.handle.db.execute(sql`
        update campaign_dispatch set lease_until = null, next_run_at = ${next}
         where campaign_id = ${d.campaign_id}`);
    }
    return due.length;
  }

  /** Para testes: roda ciclos até nenhuma campanha ter trabalho imediato. */
  async drain(maxTicks = 1000): Promise<void> {
    for (let i = 0; i < maxTicks; i++) {
      const [r] = [
        ...(await this.handle.db.execute<{ n: number }>(sql`
          select count(*)::int as n from campaign_dispatch where next_run_at <= now()`)),
      ];
      if (!r?.n) return;
      await this.tick();
    }
  }

  // ------------------------------------------------------------------ um lote de uma campanha

  private async step(tenantId: string, campaignId: string): Promise<Outcome> {
    const head = await this.head(tenantId, campaignId);
    if (head.kind !== 'go') return head.outcome;
    let budget = head.allowance;
    const numbers = await withTenant(this.handle.db, tenantId, (tx) =>
      tx.execute<{ phone_number_id: string }>(sql`
        select phone_number_id from campaign_numbers
         where campaign_id = ${campaignId} and status = 'active'
         order by phone_number_id`),
    );
    const active = [...numbers];
    let claimedAny = false;
    let capacityWait = false;
    for (const n of active) {
      if (budget <= 0) break;
      let ctx = await this.context(tenantId, campaignId, n.phone_number_id, active.length > 1);
      // a principal estava inativa e a reserva assumiu: carrega de novo com a reserva
      if (ctx === 'retry') {
        ctx = await this.context(tenantId, campaignId, n.phone_number_id, active.length > 1, false);
      }
      if (ctx === 'campaign' || ctx === 'retry') return { kind: 'stop' };
      if (!ctx) continue;
      const { claimed, capacityExhausted } = await this.reserve(ctx, budget);
      budget -= claimed.length;
      claimedAny ||= claimed.length > 0;
      capacityWait ||= capacityExhausted;
      const halt = await this.sendAll(ctx, claimed);
      if (halt === 'campaign') return { kind: 'stop' };
      if (halt === 'switch') return { kind: 'more' };
    }
    const end = await this.wrapUp(tenantId, campaignId);
    if (end) return end;
    if (await this.qualityGate(tenantId, campaignId)) return { kind: 'stop' };
    return { kind: claimedAny ? 'more' : capacityWait ? 'waiting_capacity' : 'idle' };
  }

  /**
   * Antes do lote: agendada que chegou a hora vira `running`; envios presos viram incertos; o ritmo
   * (janela, teto diário, ondas) diz quantas podem sair agora.
   */
  private async head(
    tenantId: string,
    campaignId: string,
  ): Promise<{ kind: 'go'; allowance: number } | { kind: 'halt'; outcome: Outcome }> {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [c] = [
        ...(await tx.execute<{
          status: string;
          scheduled_at: Date | null;
          batch_size: number | null;
          batch_interval_minutes: number | null;
          daily_cap: number | null;
          window_start_hour: number | null;
          window_end_hour: number | null;
        }>(sql`
          select status, scheduled_at, batch_size, batch_interval_minutes, daily_cap,
                 window_start_hour, window_end_hour
            from campaigns where id = ${campaignId}`)),
      ];
      if (!c) return { kind: 'halt', outcome: { kind: 'stop' } };
      if (c.status === 'scheduled') {
        const at = c.scheduled_at ? new Date(c.scheduled_at) : null;
        if (at && at.getTime() > Date.now())
          return { kind: 'halt', outcome: { kind: 'wait', until: at } };
        await tx.execute(sql`
          update campaigns set status = 'running', started_at = coalesce(started_at, now()),
                 updated_at = now()
           where id = ${campaignId} and status = 'scheduled'`);
      } else if (c.status !== 'running') {
        return { kind: 'halt', outcome: { kind: 'stop' } };
      }
      // processo caiu durante a chamada à Meta: não sabemos se foi aceita
      await tx.execute(sql`
        update campaign_recipients
           set status = 'uncertain', updated_at = now(),
               error_message = 'envio interrompido: confirme pelo status antes de reenviar'
         where campaign_id = ${campaignId} and status = 'sending'
           and updated_at < now() - ${STALE_SENDING}::interval`);
      const rate = this.config.CAMPAIGN_RATE_PER_TICK * 20;
      const paced = c.batch_size !== null || c.daily_cap !== null || c.window_start_hour !== null;
      if (!paced) return { kind: 'go', allowance: rate };
      const interval = c.batch_interval_minutes ?? 1;
      const [st] = [
        ...(await tx.execute<{ today: number; in_batch: number; oldest: Date | null }>(sql`
          select count(*) filter (where status = 'sending' or sent_at >=
                   (date_trunc('day', now() at time zone ${TIME_ZONE}) at time zone ${TIME_ZONE}))::int as today,
                 count(*) filter (where status = 'sending' or
                   sent_at > now() - make_interval(mins => ${interval}))::int as in_batch,
                 min(sent_at) filter (where sent_at > now() - make_interval(mins => ${interval})) as oldest
            from campaign_recipients
           where campaign_id = ${campaignId} and (status = 'sending' or sent_at is not null)`)),
      ];
      const p = pace(
        {
          batchSize: c.batch_size,
          batchIntervalMinutes: c.batch_interval_minutes,
          dailyCap: c.daily_cap,
          windowStartHour: c.window_start_hour,
          windowEndHour: c.window_end_hour,
        },
        {
          now: new Date(),
          sentToday: st?.today ?? 0,
          sentInBatch: st?.in_batch ?? 0,
          oldestInBatch: st?.oldest ? new Date(st.oldest) : null,
        },
      );
      if ('waitUntil' in p) return { kind: 'halt', outcome: { kind: 'wait', until: p.waitUntil } };
      return { kind: 'go', allowance: Math.min(rate, p.allowance ?? rate) };
    });
  }

  /**
   * Depois do lote: tudo entregue à Meta → concluída (e acerto da carteira). Sobrou só o que é de
   * números pausados → a campanha pausa explicando qual número parou.
   */
  private async wrapUp(tenantId: string, campaignId: string): Promise<Outcome | null> {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [r] = [
        ...(await tx.execute<{ left: number; active_left: number }>(sql`
          select count(*)::int as left,
                 count(*) filter (where n.status = 'active')::int as active_left
            from campaign_recipients r
            left join campaign_numbers n
              on n.campaign_id = r.campaign_id and n.phone_number_id = r.phone_number_id
           where r.campaign_id = ${campaignId} and r.status in ('pending', 'sending')`)),
      ];
      if (!r?.left) {
        await tx.execute(sql`
          update campaigns set status = 'completed', completed_at = now(), updated_at = now()
           where id = ${campaignId} and status = 'running'`);
        await settleCampaign(tx, tenantId, campaignId);
        return { kind: 'done' };
      }
      if (r.active_left === 0) {
        const paused = [
          ...(await tx.execute<{ phone: string | null; reason: string | null }>(sql`
            select p.display_phone_number as phone, n.pause_reason as reason
              from campaign_numbers n join phone_numbers p on p.id = n.phone_number_id
             where n.campaign_id = ${campaignId} and n.status = 'paused'`)),
        ];
        const who = paused
          .map((p) => `${p.phone ?? 'número'} (${p.reason ?? 'pausado'})`)
          .join('; ');
        await this.campaigns.setPaused(
          tx,
          campaignId,
          `Os números que ainda tinham mensagens pararam: ${who}. Retome quando voltarem ou finalize o disparo.`,
        );
        return { kind: 'stop' };
      }
      return null;
    });
  }

  private async sendAll(ctx: Ctx, claimed: Claimed[]): Promise<Halt> {
    let halt: Halt = false;
    // 'campaign' vence 'number' (outro worker pode ter mudado durante o await)
    const rank = { false: 0, number: 1, switch: 2, campaign: 3 } as const;
    const raise = (h: Halt) => {
      if (rank[String(h) as keyof typeof rank] > rank[String(halt) as keyof typeof rank]) halt = h;
    };
    const queue = [...claimed];
    const worker = async () => {
      for (;;) {
        const r = queue.shift();
        if (!r) return;
        if (halt) {
          await this.release(ctx, r);
          continue;
        }
        raise(await this.sendOne(ctx, r));
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, claimed.length) }, worker));
    return halt;
  }

  /** Pausa a parte de um número na operação (os outros números seguem). */
  private async pauseNumber(
    tx: Tx,
    ctx: { campaignId: string; phoneNumberId: string },
    reason: string,
  ) {
    await tx.execute(sql`
      update campaign_numbers set status = 'paused', pause_reason = ${reason}
       where campaign_id = ${ctx.campaignId} and phone_number_id = ${ctx.phoneNumberId}`);
    this.logger.warn(`campanha ${ctx.campaignId}: número pausado — ${reason}`);
  }

  /**
   * Carrega o que o envio de um número precisa. Devolve null se só o número parou (operação com
   * vários números) e 'campaign' se a campanha inteira pausou.
   */
  private async context(
    tenantId: string,
    campaignId: string,
    phoneNumberId: string,
    multi: boolean,
    allowFailover = true,
  ): Promise<Ctx | null | 'campaign' | 'retry'> {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [c] = [
        ...(await tx.execute<{
          variables: Record<string, CampaignVariable>;
          template_params: TemplateParams;
          meta_phone_number_id: string;
          display_phone: string | null;
          phone_status: string | null;
          portfolio_id: string;
          tier: string | null;
          limit_value: number | null;
          token_enc: Buffer | null;
          app_secret_enc: Buffer | null;
          conn_status: string | null;
          conn_id: string | null;
          waba_id: string;
          a_name: string;
          a_language: string;
          a_status: string;
          a_components: unknown;
          a_format: string | null;
          a_category: string | null;
          b_name: string | null;
          b_language: string | null;
          b_status: string | null;
          b_components: unknown;
          b_format: string | null;
          b_category: string | null;
        }>(sql`
          select c.variables, c.template_params, p.meta_phone_number_id, p.display_phone_number as display_phone,
                 p.status as phone_status, w.portfolio_id,
                 bp.messaging_limit_tier as tier, bp.messaging_limit_value as limit_value,
                 mc.access_token_enc as token_enc, mc.app_secret_enc, mc.status as conn_status,
                 mc.id as conn_id, w.id as waba_id,
                 ta.name as a_name, ta.language as a_language, ta.status as a_status,
                 ta.components as a_components, ta.parameter_format as a_format, ta.category as a_category,
                 tb.name as b_name, tb.language as b_language, tb.status as b_status,
                 tb.components as b_components, tb.parameter_format as b_format, tb.category as b_category
            from campaign_numbers n
            join campaigns c on c.id = n.campaign_id
            join phone_numbers p on p.id = n.phone_number_id
            join whatsapp_accounts w on w.id = p.waba_id
            join business_portfolios bp on bp.id = w.portfolio_id
            left join meta_connections mc on mc.id = w.connection_id
            join message_templates ta on ta.id = n.template_id
            left join message_templates tb on tb.id = n.template_b_id
           where n.campaign_id = ${campaignId} and n.phone_number_id = ${phoneNumberId}`)),
      ];
      if (!c) return null;
      const phone = c.display_phone ?? 'número';
      if (!c.token_enc || c.conn_status !== 'active') {
        if (
          allowFailover &&
          (await this.standby.failover(tx, tenantId, c.waba_id, 'conexão principal inativa'))
        ) {
          return 'retry';
        }
        await this.campaigns.setPaused(
          tx,
          campaignId,
          'Conexão com a Meta inativa: reconecte o token do cliente',
        );
        return 'campaign';
      }
      const problem =
        c.phone_status === 'restricted' || c.phone_status === 'disconnected'
          ? `o ${phone} está ${c.phone_status === 'restricted' ? 'restrito' : 'desconectado'} na Meta`
          : c.a_status !== 'APPROVED'
            ? `o modelo deixou de estar aprovado (status: ${c.a_status})`
            : c.b_name && c.b_status !== 'APPROVED'
              ? `o modelo B deixou de estar aprovado (status: ${c.b_status})`
              : null;
      if (problem) {
        if (multi) {
          await this.pauseNumber(tx, { campaignId, phoneNumberId }, problem);
          return null;
        }
        await this.campaigns.setPaused(tx, campaignId, `Pausada automaticamente: ${problem}`);
        return 'campaign';
      }
      return {
        tenantId,
        campaignId,
        phoneNumberId,
        displayPhone: phone,
        multi,
        portfolioId: c.portfolio_id,
        wabaId: c.waba_id,
        connectionId: c.conn_id as string,
        limit: effectiveLimit(c.tier, c.limit_value, this.config),
        metaPhoneId: c.meta_phone_number_id,
        token: await decryptSecret(Buffer.from(c.token_enc), this.keys),
        appSecret: c.app_secret_enc
          ? await decryptSecret(Buffer.from(c.app_secret_enc), this.keys)
          : undefined,
        templates: {
          a: {
            name: c.a_name,
            language: c.a_language,
            analysis: analyzeTemplate(c.a_components, c.a_format, c.a_category),
          },
          b:
            c.b_name && c.b_language
              ? {
                  name: c.b_name,
                  language: c.b_language,
                  analysis: analyzeTemplate(c.b_components, c.b_format, c.b_category),
                }
              : undefined,
        },
        variables: c.variables,
        templateParams: c.template_params ?? {},
      };
    });
  }

  /**
   * Reserva atômica (lock por portfolio): destinatário que já recebeu template nas últimas 24 h
   * não consome vaga; os demais só até o limite (usados + em voo).
   */
  private async reserve(ctx: Ctx, max: number) {
    return withTenant(this.handle.db, ctx.tenantId, async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${ctx.portfolioId}::text, 7))`,
      );
      let available = Number.POSITIVE_INFINITY;
      if (ctx.limit !== null) {
        const used = await this.campaigns.usedInWindow(tx, ctx.portfolioId);
        const [inflight] = [
          ...(await tx.execute<{ n: number }>(sql`
            select count(*)::int as n
              from campaign_recipients r
              join phone_numbers p on p.id = r.phone_number_id
              join whatsapp_accounts w on w.id = p.waba_id
             where w.portfolio_id = ${ctx.portfolioId} and r.status = 'sending'`)),
        ];
        available = ctx.limit - used - (inflight?.n ?? 0);
      }
      const rows = [
        ...(await tx.execute<{
          id: number;
          contact_id: string;
          phone_e164: string;
          phone_hash: Buffer;
          name: string | null;
          attributes: Record<string, unknown> | null;
          attempts: number;
          variant: 'a' | 'b';
          in_window: boolean;
          pair_blocked: boolean;
        }>(sql`
          select r.id, r.contact_id, c.phone_e164, c.phone_hash, c.name, c.attributes, r.attempts,
                 r.variant,
                 coalesce(u.last_sent_at > now() - interval '24 hours', false) as in_window,
                 coalesce(u.last_sent_at > now() - ${PAIR_GAP}::interval, false) as pair_blocked
            from campaign_recipients r
            join contacts c on c.id = r.contact_id
            left join capacity_usage u
              on u.portfolio_id = ${ctx.portfolioId} and u.phone_hash = c.phone_hash
           where r.campaign_id = ${ctx.campaignId} and r.phone_number_id = ${ctx.phoneNumberId}
             and r.status = 'pending'
             and (r.next_attempt_at is null or r.next_attempt_at <= now())
           order by r.id
           limit ${Math.min(max, this.config.CAMPAIGN_RATE_PER_TICK)}
           for update of r skip locked`)),
      ];
      const chosen: Claimed[] = [];
      const pairDelayed: number[] = [];
      let capacityExhausted = false;
      for (const r of rows) {
        if (r.pair_blocked) {
          pairDelayed.push(Number(r.id));
          continue;
        }
        if (!r.in_window) {
          if (available <= 0) {
            // sem vaga para contato novo; quem já está na janela de 24 h ainda pode ir
            capacityExhausted = true;
            continue;
          }
          available--;
        }
        chosen.push({
          id: Number(r.id),
          contactId: r.contact_id,
          phone: r.phone_e164,
          phoneHash: Buffer.from(r.phone_hash),
          name: r.name,
          attributes: r.attributes,
          attempts: r.attempts + 1,
          variant: r.variant,
        });
      }
      if (pairDelayed.length) {
        await tx.execute(sql`
          update campaign_recipients set next_attempt_at = now() + ${PAIR_GAP}::interval
           where id in ${sql.raw(`(${pairDelayed.join(',')})`)}`);
      }
      if (chosen.length) {
        await tx.execute(sql`
          update campaign_recipients
             set status = 'sending', attempts = attempts + 1, updated_at = now()
           where id in ${sql.raw(`(${chosen.map((c) => c.id).join(',')})`)}`);
      }
      return { claimed: chosen, capacityExhausted };
    });
  }

  /** Envia um destinatário e grava o resultado. Devolve o que deve parar (se algo). */
  private async sendOne(ctx: Ctx, r: Claimed): Promise<Halt> {
    const tpl = r.variant === 'b' && ctx.templates.b ? ctx.templates.b : ctx.templates.a;
    const params = resolveParams(
      tpl.analysis,
      ctx.variables,
      { name: r.name, attributes: r.attributes },
      ctx.templateParams,
    );
    if (!params.ok) {
      await this.finish(ctx, r, { status: 'skipped', errorMessage: params.reason });
      return false;
    }
    let res: SendMessageResult;
    try {
      res = await this.meta.withToken(ctx.token, ctx.appSecret).sendTemplate(ctx.metaPhoneId, {
        to: r.phone,
        name: tpl.name,
        language: tpl.language,
        bodyParameters: params.params,
        header: params.header,
        buttons: params.buttons,
      });
    } catch (err) {
      return this.onError(ctx, r, err);
    }
    await withTenant(this.handle.db, ctx.tenantId, async (tx) => {
      await tx.execute(sql`
        update campaign_recipients
           set status = 'accepted', wamid = ${res.wamid}, sent_at = now(), error_code = null,
               error_message = ${res.messageStatus === 'held_for_quality_assessment' ? 'retida pela Meta para avaliação de qualidade (pacing)' : null},
               updated_at = now()
         where id = ${r.id} and status = 'sending'`);
      await tx.execute(sql`
        insert into capacity_usage (portfolio_id, tenant_id, phone_hash, last_sent_at)
        values (${ctx.portfolioId}, ${ctx.tenantId}, ${r.phoneHash}, now())
        on conflict (portfolio_id, phone_hash) do update set last_sent_at = excluded.last_sent_at`);
    });
    return false;
  }

  private async onError(ctx: Ctx, r: Claimed, err: unknown): Promise<Halt> {
    if (err instanceof MetaNetworkError && err.ambiguous) {
      await this.finish(ctx, r, {
        status: 'uncertain',
        errorMessage: 'tempo esgotado: a Meta pode ter aceitado; não reenviado automaticamente',
      });
      return false;
    }
    const info = classifyMetaError(err);
    const code = info.code;
    const message = `${info.description}${code ? ` (código ${code})` : ''}`;
    const backoff = (base: number) => Math.min(base * 2 ** (r.attempts - 1), 600);
    switch (info.action) {
      case 'retry':
      case 'retry_slower':
      case 'reschedule_recipient': {
        if (r.attempts >= MAX_ATTEMPTS) {
          await this.finish(ctx, r, { status: 'failed', code, errorMessage: message });
          return false;
        }
        const secs = info.action === 'reschedule_recipient' ? 4 ** r.attempts : backoff(5);
        await withTenant(this.handle.db, ctx.tenantId, (tx) =>
          tx.execute(sql`
            update campaign_recipients
               set status = 'pending', next_attempt_at = now() + make_interval(secs => ${secs}),
                   error_code = ${code}, error_message = ${message}, updated_at = now()
             where id = ${r.id} and status = 'sending'`),
        );
        return false;
      }
      case 'skip_recipient':
        await this.finish(ctx, r, { status: 'skipped', code, errorMessage: message });
        return false;
      case 'suppress_contact':
        await this.finish(ctx, r, {
          status: 'skipped',
          code,
          errorMessage: message,
          suppress: true,
        });
        return false;
      case 'fail_recipient':
        await this.finish(ctx, r, {
          status: 'failed',
          code,
          errorMessage: message,
          markInvalid: code === 131026,
        });
        return false;
      case 'pause_tenant':
      case 'reconnect':
        await this.release(ctx, r);
        if (await this.pauseTenant(ctx, message, info.action === 'reconnect')) return 'switch';
        return 'campaign';
      default:
        // pause_campaign, pause_campaign_sync_template, fix_request, uncertain sem rede
        await this.release(ctx, r);
        if (ctx.multi && code !== null && code !== undefined && NUMBER_LEVEL.has(code)) {
          await withTenant(this.handle.db, ctx.tenantId, (tx) =>
            this.pauseNumber(tx, ctx, `${ctx.displayPhone}: ${message}`),
          );
          return 'number';
        }
        await withTenant(this.handle.db, ctx.tenantId, (tx) =>
          this.campaigns.setPaused(tx, ctx.campaignId, `Pausada automaticamente: ${message}`),
        );
        this.logger.warn(`campanha ${ctx.campaignId} pausada: ${message}`);
        return 'campaign';
    }
  }

  private async finish(
    ctx: Ctx,
    r: Claimed,
    o: {
      status: 'failed' | 'skipped' | 'uncertain';
      code?: number | null;
      errorMessage: string;
      suppress?: boolean;
      markInvalid?: boolean;
    },
  ) {
    await withTenant(this.handle.db, ctx.tenantId, async (tx) => {
      await tx.execute(sql`
        update campaign_recipients
           set status = ${o.status}, error_code = ${o.code ?? null}, error_message = ${o.errorMessage},
               failed_at = ${o.status === 'failed' ? sql`now()` : sql`failed_at`}, updated_at = now()
         where id = ${r.id} and status = 'sending'`);
      if (o.suppress) {
        await suppressContact(
          tx,
          ctx.tenantId,
          r.phoneHash,
          maskPhone(r.phone),
          'marketing_opt_out',
        );
      }
      if (o.markInvalid) {
        await tx.execute(sql`update contacts set invalid_at = now() where id = ${r.contactId}`);
      }
    });
  }

  /** Devolve à fila sem gastar tentativa (campanha ou número vai pausar). */
  private async release(ctx: Ctx, r: Claimed) {
    await withTenant(this.handle.db, ctx.tenantId, (tx) =>
      tx.execute(sql`
        update campaign_recipients set status = 'pending', attempts = greatest(attempts - 1, 0),
               updated_at = now()
         where id = ${r.id} and status = 'sending'`),
    );
  }

  /**
   * Erro de conta/token: marca a conexão que falhou e, havendo reserva ativa, troca para ela sem
   * pausar (devolve true). Sem reserva, pausa as campanhas do cliente.
   */
  private async pauseTenant(ctx: Ctx, message: string, reconnect: boolean): Promise<boolean> {
    const switched = await withTenant(this.handle.db, ctx.tenantId, async (tx) => {
      if (reconnect) {
        await tx.execute(sql`
          update meta_connections set status = 'broken', updated_at = now(),
                 last_error = ${JSON.stringify({ message, at: new Date().toISOString() })}::jsonb
           where id = ${ctx.connectionId}`);
        if (await this.standby.failover(tx, ctx.tenantId, ctx.wabaId, message, ctx.connectionId)) {
          return true;
        }
      }
      const running = await tx.execute<{ id: string }>(
        sql`select id from campaigns where status in ('running', 'scheduled')`,
      );
      for (const c of running) {
        await this.campaigns.setPaused(tx, c.id, `Pausada automaticamente (cliente): ${message}`);
      }
      return false;
    });
    if (!switched) this.logger.warn(`cliente ${ctx.tenantId}: campanhas pausadas — ${message}`);
    return switched;
  }

  /** Portão simples: falhas acima de 10% (com amostra mínima) pausam a campanha. */
  private async qualityGate(tenantId: string, campaignId: string): Promise<boolean> {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [r] = [
        ...(await tx.execute<{ attempted: number; failed: number }>(sql`
          select count(*) filter (where status in ('accepted','sent','delivered','read','failed'))::int as attempted,
                 count(*) filter (where status = 'failed')::int as failed
            from campaign_recipients where campaign_id = ${campaignId}`)),
      ];
      if (!r || r.attempted < MIN_SAMPLE || r.failed / r.attempted <= FAIL_RATE) return false;
      await this.campaigns.setPaused(
        tx,
        campaignId,
        `Pausada automaticamente: ${Math.round((100 * r.failed) / r.attempted)}% de falhas (limite 10%). Revise a lista e o modelo antes de retomar.`,
      );
      return true;
    });
  }
}

/**
 * Supressão automática (opt-out): grava, tira o contato das listas e cancela envios pendentes
 * dele em todas as campanhas do cliente. Idempotente.
 */
export async function suppressContact(
  tx: Tx,
  tenantId: string,
  phoneHash: Buffer,
  phoneMasked: string,
  reason: 'opt_out_keyword' | 'opt_out_button' | 'marketing_opt_out',
): Promise<boolean> {
  const inserted = await tx.execute(sql`
    insert into suppressions (tenant_id, phone_hash, phone_masked, reason)
    values (${tenantId}, ${phoneHash}, ${phoneMasked}, ${reason})
    on conflict do nothing`);
  await tx.execute(sql`
    update campaign_recipients r set status = 'skipped', error_message = 'contato pediu para sair (opt-out)',
           updated_at = now()
      from contacts c
     where c.id = r.contact_id and c.tenant_id = ${tenantId} and c.phone_hash = ${phoneHash}
       and r.status = 'pending'`);
  const removed = await tx.execute<{ list_id: string }>(sql`
    delete from contact_list_members m using contacts c
     where c.id = m.contact_id and c.tenant_id = ${tenantId} and c.phone_hash = ${phoneHash}
    returning m.list_id`);
  for (const { list_id } of removed) {
    await tx.execute(
      sql`update contact_lists set size = greatest(size - 1, 0) where id = ${list_id}`,
    );
  }
  return Number((inserted as unknown as { count?: number }).count ?? 0) > 0;
}
