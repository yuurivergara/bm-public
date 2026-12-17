import {
  businessPortfolios,
  type CampaignStatus,
  type CampaignVariable,
  campaignDispatch,
  campaignNumbers,
  campaigns,
  contactLists,
  type DbHandle,
  messageTemplates,
  metaConnections,
  orm,
  phoneNumbers,
  type Tx,
  tenants,
  whatsappAccounts,
  withTenant,
} from '@bm/db';
import { maskPhone } from '@bm/shared';
import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from '../core/audit.service';
import { DB } from '../core/tokens';
import { allocate } from './allocate';
import {
  messagePrice,
  reserveForCampaign,
  settleCampaign,
  walletBalance,
} from './campaign-billing';
import { rampOf } from './ramp';
import {
  analyzeTemplate,
  paramsErrors,
  renderBody,
  resolveValue,
  type TemplateParams,
} from './render';

const { and, desc, eq, inArray, sql } = orm;

export interface CreateCampaignInput {
  name: string;
  listId: string;
  templateId: string;
  /** Um número (compatível com a S5) ou vários, com teto opcional (D-24). */
  phoneNumberId?: string;
  phoneNumbers?: { phoneNumberId: string; cap?: number | null }[];
  variables: Record<string, CampaignVariable>;
  templateParams?: TemplateParams;
  /** A/B: modelo B e a % da audiência que recebe B. */
  templateBId?: string | null;
  abSplit?: number | null;
  scheduledAt?: Date | null;
  batchSize?: number | null;
  batchIntervalMinutes?: number | null;
  dailyCap?: number | null;
  windowStartHour?: number | null;
  windowEndHour?: number | null;
}

/** Quem pode receber de uma lista: sem inválidos e sem opt-out. */
const ELIGIBLE = (listId: string) => sql`
  from contact_list_members m join contacts c on c.id = m.contact_id
 where m.list_id = ${listId} and c.invalid_at is null
   and not exists (select 1 from suppressions s
                    where s.tenant_id = c.tenant_id and s.phone_hash = c.phone_hash)`;

export type Counts = Record<
  | 'total'
  | 'pending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'skipped'
  | 'uncertain'
  | 'cancelled',
  number
>;

const emptyCounts = (): Counts => ({
  total: 0,
  pending: 0,
  sent: 0,
  delivered: 0,
  read: 0,
  failed: 0,
  skipped: 0,
  uncertain: 0,
  cancelled: 0,
});

/** Status do destinatário → contador do painel. */
const BUCKET: Record<string, keyof Counts> = {
  pending: 'pending',
  sending: 'pending',
  accepted: 'sent',
  sent: 'sent',
  delivered: 'delivered',
  read: 'read',
  failed: 'failed',
  skipped: 'skipped',
  uncertain: 'uncertain',
  cancelled: 'cancelled',
};

/** Filtro do painel → status internos (o painel agrupa como os contadores). */
const GROUPS: Record<string, string[]> = {
  pending: ['pending', 'sending'],
  sent: ['accepted', 'sent'],
};
function statusGroup(status: string): string {
  const list = GROUPS[status] ?? (status in BUCKET ? [status] : []);
  return list.length ? list.map((x) => `'${x}'`).join(',') : "'__none__'";
}

/** Limite efetivo do portfolio (null = ilimitado). */
export function effectiveLimit(
  tier: string | null,
  value: number | null,
  config: Pick<AppConfig, 'CAPACITY_MARGIN' | 'DEFAULT_MESSAGING_LIMIT'>,
): number | null {
  if (tier === 'TIER_UNLIMITED' && value === null) return null;
  return Math.floor((value ?? config.DEFAULT_MESSAGING_LIMIT) * config.CAPACITY_MARGIN);
}

@Injectable()
export class CampaignsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ leitura

  async list(tenantId: string, projectId?: string) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const rows = await this.baseQuery(tx)
        .where(projectId ? eq(campaigns.projectId, projectId) : undefined)
        .orderBy(desc(campaigns.createdAt))
        .limit(200);
      const counts = await this.counts(tx, null);
      return { data: rows.map((r) => this.view(r, counts.get(r.id))) };
    });
  }

  async get(tenantId: string, campaignId: string) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, (tx) => this.load(tx, campaignId));
  }

  async recipients(
    tenantId: string,
    campaignId: string,
    q: { status?: string; after?: number; limit: number },
  ) {
    await this.get(tenantId, campaignId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const rows = await tx.execute<{
        id: number;
        phone_e164: string;
        name: string | null;
        status: string;
        error_code: number | null;
        error_message: string | null;
        updated_at: string;
      }>(sql`
        select r.id, c.phone_e164, c.name, r.status, r.error_code, r.error_message, r.updated_at
          from campaign_recipients r join contacts c on c.id = r.contact_id
         where r.campaign_id = ${campaignId}
           ${q.status ? sql`and r.status in ${sql.raw(`(${statusGroup(q.status)})`)}` : sql``}
           ${q.after ? sql`and r.id > ${q.after}` : sql``}
         order by r.id
         limit ${q.limit + 1}`);
      const list = [...rows];
      const page = list.slice(0, q.limit);
      return {
        data: page.map((r) => ({
          id: Number(r.id),
          phoneMasked: maskPhone(r.phone_e164),
          name: r.name,
          status: r.status,
          errorCode: r.error_code,
          errorMessage: r.error_message,
          updatedAt: r.updated_at,
        })),
        next: list.length > q.limit ? Number(page[page.length - 1]?.id) : null,
      };
    });
  }

  /** Limite de 24 h por portfolio e números do cliente. */
  async capacity(tenantId: string) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const portfolios = await tx
        .select({
          id: businessPortfolios.id,
          name: businessPortfolios.name,
          tier: businessPortfolios.messagingLimitTier,
          value: businessPortfolios.messagingLimitValue,
          verificationStatus: businessPortfolios.verificationStatus,
        })
        .from(businessPortfolios);
      const out = [];
      for (const p of portfolios) {
        const used = await this.usedInWindow(tx, p.id);
        const limit = effectiveLimit(p.tier, p.value, this.config);
        const phones = await tx
          .select({
            id: phoneNumbers.id,
            displayPhone: phoneNumbers.displayPhoneNumber,
            verifiedName: phoneNumbers.verifiedName,
            status: phoneNumbers.status,
            qualityRating: phoneNumbers.qualityRating,
            throughput: phoneNumbers.throughputLevel,
          })
          .from(phoneNumbers)
          .innerJoin(whatsappAccounts, eq(whatsappAccounts.id, phoneNumbers.wabaId))
          .where(eq(whatsappAccounts.portfolioId, p.id));
        const [u] = [
          ...(await tx.execute<{ d7: number; d30: number }>(sql`
            select count(*) filter (where last_sent_at > now() - interval '7 days')::int as d7,
                   count(*) filter (where last_sent_at > now() - interval '30 days')::int as d30
              from capacity_usage where portfolio_id = ${p.id}`)),
        ];
        const order = ['RED', 'YELLOW', 'GREEN'];
        const worst =
          order.find((q) => phones.some((ph) => ph.qualityRating === q)) ??
          (phones.length ? 'UNKNOWN' : null);
        out.push({
          portfolioId: p.id,
          name: p.name,
          tier: p.tier,
          metaLimit: p.value,
          limit,
          used24h: used,
          available: limit === null ? null : Math.max(0, limit - used),
          unique7d: u?.d7 ?? 0,
          unique30d: u?.d30 ?? 0,
          verificationStatus: p.verificationStatus,
          ramp: rampOf({
            tier: p.tier,
            limit: p.value,
            unique7d: u?.d7 ?? 0,
            unique30d: u?.d30 ?? 0,
            verificationStatus: p.verificationStatus,
            worstQuality: worst,
          }),
          phoneNumbers: phones,
        });
      }
      // Atalhos para o painel quando há um só portfolio (caso comum).
      const first = out[0];
      return {
        limit: first?.limit ?? null,
        used24h: first?.used24h ?? 0,
        available: first?.available ?? null,
        phoneNumbers: out.flatMap((p) => p.phoneNumbers),
        portfolios: out,
      };
    });
  }

  /** Prévia da mensagem com os dados de um contato de exemplo (ou do primeiro da lista). */
  async preview(tenantId: string, campaignId: string) {
    const c = await this.get(tenantId, campaignId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [tpl] = await tx
        .select()
        .from(messageTemplates)
        .where(eq(messageTemplates.id, c.templateId));
      const a = analyzeTemplate(tpl?.components, tpl?.parameterFormat, tpl?.category);
      const [sample] = [
        ...(await tx.execute<{ name: string | null; attributes: Record<string, unknown> }>(sql`
          select c.name, c.attributes from contact_list_members m join contacts c on c.id = m.contact_id
           where m.list_id = ${c.listId} limit 1`)),
      ];
      const values: Record<string, string> = {};
      for (const p of a.placeholders) {
        values[p] = resolveValue(c.variables[p], {
          name: sample?.name ?? null,
          attributes: sample?.attributes ?? {},
        });
      }
      return { body: renderBody(a, values), placeholders: a.placeholders };
    });
  }

  // ------------------------------------------------------------------ escrita

  async create(tenantId: string, input: CreateCampaignInput, ctx: RequestContext) {
    await this.requireTenant(tenantId);
    const wanted =
      input.phoneNumbers ?? (input.phoneNumberId ? [{ phoneNumberId: input.phoneNumberId }] : []);
    if (!wanted.length) {
      throw new AppError(HttpStatus.BAD_REQUEST, 'phone_required', 'Escolha ao menos um número');
    }
    if (new Set(wanted.map((n) => n.phoneNumberId)).size !== wanted.length) {
      throw new AppError(HttpStatus.BAD_REQUEST, 'duplicate_phone', 'Número repetido na operação');
    }
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [list] = await tx
        .select({ id: contactLists.id, size: contactLists.size })
        .from(contactLists)
        .where(eq(contactLists.id, input.listId));
      if (!list) throw new AppError(HttpStatus.NOT_FOUND, 'list_not_found', 'Lista não encontrada');
      const tplA = await this.template(tx, input.templateId);
      this.checkTemplate(tplA, input.variables, input.templateParams);
      const tplB = input.templateBId ? await this.template(tx, input.templateBId) : null;
      if (tplB) {
        if (tplB.id === tplA.id) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'ab_same_template',
            'No teste A/B, escolha dois modelos diferentes',
          );
        }
        this.checkTemplate(tplB, input.variables, input.templateParams);
      }
      const resolved = [];
      for (const n of wanted) {
        const phone = await this.phone(tx, n.phoneNumberId);
        resolved.push({
          phoneNumberId: phone.id,
          cap: n.cap ?? null,
          templateId: (await this.templateOn(tx, tplA, phone)).id,
          templateBId: tplB ? (await this.templateOn(tx, tplB, phone)).id : null,
        });
      }
      const first = resolved[0] as (typeof resolved)[number];
      const [row] = await tx
        .insert(campaigns)
        .values({
          tenantId,
          name: input.name,
          listId: input.listId,
          templateId: first.templateId,
          phoneNumberId: first.phoneNumberId,
          variables: input.variables,
          templateParams: input.templateParams ?? {},
          audienceSize: list.size,
          templateBId: tplB ? first.templateBId : null,
          abSplit: tplB ? (input.abSplit ?? 50) : null,
          scheduledAt: input.scheduledAt ?? null,
          batchSize: input.batchSize ?? null,
          batchIntervalMinutes: input.batchSize ? (input.batchIntervalMinutes ?? null) : null,
          dailyCap: input.dailyCap ?? null,
          windowStartHour: input.windowStartHour ?? null,
          windowEndHour: input.windowStartHour == null ? null : (input.windowEndHour ?? null),
          createdBy: ctx.userId ?? null,
        })
        .returning({ id: campaigns.id });
      const id = row?.id as string;
      await tx
        .insert(campaignNumbers)
        .values(resolved.map((n) => ({ ...n, campaignId: id, tenantId })));
      await this.audit.record(
        ctx,
        {
          action: 'campaign.create',
          entityType: 'campaign',
          entityId: id,
          tenantId,
          after: {
            name: input.name,
            listId: input.listId,
            templateId: input.templateId,
            templateBId: input.templateBId ?? null,
            numbers: resolved.map((n) => n.phoneNumberId),
          },
        },
        tx,
      );
      return this.load(tx, id);
    });
  }

  /** Audiência que pode receber, preço e custo, antes de criar o disparo. */
  async estimate(tenantId: string, listId: string) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [r] = [
        ...(await tx.execute<{ n: number }>(sql`select count(*)::int as n ${ELIGIBLE(listId)}`)),
      ];
      const audience = r?.n ?? 0;
      let priceMillis: number | null = null;
      let reason: string | null = null;
      try {
        priceMillis = await messagePrice(tx, tenantId);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        reason = err.message;
      }
      const balanceMillis = await walletBalance(tx, tenantId);
      const costMillis = priceMillis === null ? null : audience * priceMillis;
      return {
        audience,
        priceMillis,
        costMillis,
        balanceMillis,
        enough: costMillis !== null && balanceMillis >= costMillis,
        reason,
      };
    });
  }

  /**
   * Valida tudo de novo, congela a audiência (sem suprimidos/inválidos), divide entre os números,
   * sorteia a variante do A/B, reserva o custo na carteira e põe na fila do motor (na hora ou no
   * horário agendado).
   */
  async start(tenantId: string, campaignId: string, ctx: RequestContext) {
    await this.requireApproved(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.lock(tx, campaignId);
      if (c.status !== 'draft') throw this.badState(c.status, 'iniciar');
      const numbers = await tx
        .select()
        .from(campaignNumbers)
        .where(eq(campaignNumbers.campaignId, campaignId));
      for (const n of numbers) {
        const phone = await this.phone(tx, n.phoneNumberId);
        const label = phone.displayPhone ?? 'número';
        if (phone.status === 'restricted' || phone.status === 'disconnected') {
          throw new AppError(
            HttpStatus.CONFLICT,
            'phone_not_ready',
            `O ${label} está ${phone.status === 'restricted' ? 'restrito' : 'desconectado'} na Meta`,
          );
        }
        if (phone.connectionStatus !== 'active') {
          throw new AppError(
            HttpStatus.CONFLICT,
            'connection_inactive',
            'A conexão com a Meta deste cliente não está ativa: reconecte o token',
          );
        }
        this.checkTemplate(await this.template(tx, n.templateId), c.variables, c.templateParams);
        if (n.templateBId)
          this.checkTemplate(await this.template(tx, n.templateBId), c.variables, c.templateParams);
      }
      const price = await messagePrice(tx, tenantId);
      const inserted = await tx.execute(sql`
        insert into campaign_recipients (campaign_id, tenant_id, contact_id, variant)
        select ${campaignId}, ${tenantId}, c.id,
               case when ${c.abSplit}::int is not null
                     and abs(hashtext(c.id::text)) % 100 < ${c.abSplit}::int then 'b' else 'a' end
          ${ELIGIBLE(c.listId)}
        on conflict (campaign_id, contact_id) do nothing`);
      const size = Number((inserted as unknown as { count?: number }).count ?? 0);
      if (size === 0) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'empty_audience',
          'A lista não tem contatos que possam receber (vazia ou todos em opt-out)',
        );
      }
      await this.distribute(tx, campaignId, numbers, size);
      await tx
        .update(campaigns)
        .set({ messagePriceMillis: price })
        .where(eq(campaigns.id, campaignId));
      await reserveForCampaign(
        tx,
        tenantId,
        { id: campaignId, name: c.name, priceMillis: price },
        size,
      );
      const scheduled = c.scheduledAt && c.scheduledAt.getTime() > Date.now();
      await tx
        .update(campaigns)
        .set({
          status: scheduled ? 'scheduled' : 'running',
          audienceSize: size,
          startedAt: scheduled ? null : new Date(),
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, campaignId));
      await tx
        .insert(campaignDispatch)
        .values({
          campaignId,
          tenantId,
          nextRunAt: scheduled ? (c.scheduledAt as Date) : new Date(),
        })
        .onConflictDoNothing();
      await this.audit.record(
        ctx,
        {
          action: scheduled ? 'campaign.schedule' : 'campaign.start',
          entityType: 'campaign',
          entityId: campaignId,
          tenantId,
          after: {
            audience: size,
            costMillis: size * price,
            scheduledAt: scheduled ? c.scheduledAt : null,
          },
        },
        tx,
      );
      return this.load(tx, campaignId);
    });
  }

  /** Reparte os destinatários entre os números (partes iguais, respeitando tetos). */
  private async distribute(
    tx: Tx,
    campaignId: string,
    numbers: { phoneNumberId: string; cap: number | null }[],
    size: number,
  ) {
    const parts = allocate(
      size,
      numbers.map((n) => n.cap),
    );
    if (!parts) {
      const caps = numbers.reduce((a, n) => a + (n.cap ?? 0), 0);
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'caps_too_low',
        `A soma dos tetos dos números (${caps}) é menor que a audiência (${size}). Aumente um teto ou deixe um número sem teto.`,
        { caps, audience: size },
      );
    }
    let bound = 0;
    const cases = numbers.flatMap((n, i) => {
      if (!parts[i]) return [];
      bound += parts[i] as number;
      return [sql`when rn <= ${bound} then ${n.phoneNumberId}::uuid`];
    });
    await tx.execute(sql`
      update campaign_recipients r set phone_number_id = x.pid
        from (select id, case ${sql.join(cases, sql` `)} end as pid
                from (select id, row_number() over (order by id) as rn
                        from campaign_recipients where campaign_id = ${campaignId}) t) x
       where r.id = x.id`);
  }

  async pause(tenantId: string, campaignId: string, ctx: RequestContext) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.lock(tx, campaignId);
      if (c.status !== 'running' && c.status !== 'scheduled')
        throw this.badState(c.status, 'pausar');
      await this.setPaused(tx, campaignId, 'Pausada manualmente');
      await this.audit.record(
        ctx,
        { action: 'campaign.pause', entityType: 'campaign', entityId: campaignId, tenantId },
        tx,
      );
      return this.load(tx, campaignId);
    });
  }

  /** Retoma: os números pausados voltam (o motor confere de novo cada um); agendada volta a esperar. */
  async resume(tenantId: string, campaignId: string, ctx: RequestContext) {
    await this.requireApproved(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.lock(tx, campaignId);
      if (c.status !== 'paused') throw this.badState(c.status, 'retomar');
      const numbers = await tx
        .select()
        .from(campaignNumbers)
        .where(eq(campaignNumbers.campaignId, campaignId));
      for (const n of numbers) {
        this.checkTemplate(await this.template(tx, n.templateId), c.variables, c.templateParams);
        if (n.templateBId)
          this.checkTemplate(await this.template(tx, n.templateBId), c.variables, c.templateParams);
      }
      await tx
        .update(campaignNumbers)
        .set({ status: 'active', pauseReason: null })
        .where(eq(campaignNumbers.campaignId, campaignId));
      const scheduled = c.scheduledAt && c.scheduledAt.getTime() > Date.now();
      await tx
        .update(campaigns)
        .set({
          status: scheduled ? 'scheduled' : 'running',
          pauseReason: null,
          startedAt: c.startedAt ?? (scheduled ? null : new Date()),
          updatedAt: new Date(),
        })
        .where(eq(campaigns.id, campaignId));
      await tx
        .insert(campaignDispatch)
        .values({
          campaignId,
          tenantId,
          nextRunAt: scheduled ? (c.scheduledAt as Date) : new Date(),
        })
        .onConflictDoNothing();
      await this.audit.record(
        ctx,
        { action: 'campaign.resume', entityType: 'campaign', entityId: campaignId, tenantId },
        tx,
      );
      return this.load(tx, campaignId);
    });
  }

  async cancel(tenantId: string, campaignId: string, ctx: RequestContext) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.lock(tx, campaignId);
      if (!['draft', 'scheduled', 'running', 'paused'].includes(c.status))
        throw this.badState(c.status, 'cancelar');
      await tx.execute(sql`
        update campaign_recipients set status = 'cancelled', updated_at = now()
         where campaign_id = ${campaignId} and status = 'pending'`);
      await tx
        .update(campaigns)
        .set({ status: 'cancelled', completedAt: new Date(), updatedAt: new Date() })
        .where(eq(campaigns.id, campaignId));
      await tx.delete(campaignDispatch).where(eq(campaignDispatch.campaignId, campaignId));
      await settleCampaign(tx, tenantId, campaignId);
      await this.audit.record(
        ctx,
        { action: 'campaign.cancel', entityType: 'campaign', entityId: campaignId, tenantId },
        tx,
      );
      return this.load(tx, campaignId);
    });
  }

  /**
   * Finaliza antes do fim: quem não recebeu continua na lista e fica como "não enviado"; o que
   * foi enviado é cobrado e o resto da reserva volta para a carteira.
   */
  async finish(tenantId: string, campaignId: string, ctx: RequestContext) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.lock(tx, campaignId);
      if (!['scheduled', 'running', 'paused'].includes(c.status))
        throw this.badState(c.status, 'finalizar');
      const left = await tx.execute(sql`
        update campaign_recipients set status = 'cancelled', updated_at = now(),
               error_message = 'não enviado: disparo finalizado antes'
         where campaign_id = ${campaignId} and status = 'pending'`);
      await tx.execute(sql`
        update campaign_recipients set status = 'uncertain', updated_at = now(),
               error_message = 'envio interrompido: confirme pelo status antes de reenviar'
         where campaign_id = ${campaignId} and status = 'sending'`);
      await tx
        .update(campaigns)
        .set({ status: 'completed', completedAt: new Date(), updatedAt: new Date() })
        .where(eq(campaigns.id, campaignId));
      await tx.delete(campaignDispatch).where(eq(campaignDispatch.campaignId, campaignId));
      await settleCampaign(tx, tenantId, campaignId);
      await this.audit.record(
        ctx,
        {
          action: 'campaign.finish',
          entityType: 'campaign',
          entityId: campaignId,
          tenantId,
          after: { notSent: Number((left as unknown as { count?: number }).count ?? 0) },
        },
        tx,
      );
      return this.load(tx, campaignId);
    });
  }

  /**
   * Reenvia as incertas (a Meta pode ou não ter aceitado). Só as sem `wamid`: as que têm já foram
   * aceitas. O painel pede confirmação porque o contato pode receber duas vezes.
   */
  async retryUncertain(tenantId: string, campaignId: string, ctx: RequestContext) {
    await this.requireApproved(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.lock(tx, campaignId);
      if (!['paused', 'completed'].includes(c.status)) throw this.badState(c.status, 'reenviar');
      const moved = await tx.execute(sql`
        update campaign_recipients
           set status = 'pending', next_attempt_at = null, error_code = null, error_message = null,
               updated_at = now()
         where campaign_id = ${campaignId} and status = 'uncertain' and wamid is null`);
      const n = Number((moved as unknown as { count?: number }).count ?? 0);
      if (n === 0) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'nothing_to_retry',
          'Não há mensagens incertas para reenviar',
        );
      }
      await reserveForCampaign(
        tx,
        tenantId,
        { id: campaignId, name: c.name, priceMillis: c.messagePriceMillis },
        n,
      );
      await tx
        .update(campaignNumbers)
        .set({ status: 'active', pauseReason: null })
        .where(eq(campaignNumbers.campaignId, campaignId));
      await tx
        .update(campaigns)
        .set({ status: 'running', pauseReason: null, completedAt: null, updatedAt: new Date() })
        .where(eq(campaigns.id, campaignId));
      await tx.insert(campaignDispatch).values({ campaignId, tenantId }).onConflictDoNothing();
      await this.audit.record(
        ctx,
        {
          action: 'campaign.retry_uncertain',
          entityType: 'campaign',
          entityId: campaignId,
          tenantId,
          after: { recipients: n },
        },
        tx,
      );
      return this.load(tx, campaignId);
    });
  }

  /** Usado também pelo motor (pausa automática com motivo). */
  async setPaused(tx: Tx, campaignId: string, reason: string) {
    await tx
      .update(campaigns)
      .set({ status: 'paused', pauseReason: reason, updatedAt: new Date() })
      .where(
        and(eq(campaigns.id, campaignId), inArray(campaigns.status, ['running', 'scheduled'])),
      );
    await tx.delete(campaignDispatch).where(eq(campaignDispatch.campaignId, campaignId));
  }

  async usedInWindow(tx: Tx, portfolioId: string): Promise<number> {
    const [r] = [
      ...(await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from capacity_usage
         where portfolio_id = ${portfolioId} and last_sent_at > now() - interval '24 hours'`)),
    ];
    return r?.n ?? 0;
  }

  // ------------------------------------------------------------------ auxiliares

  private baseQuery(tx: Tx) {
    return tx
      .select({
        id: campaigns.id,
        name: campaigns.name,
        status: campaigns.status,
        pauseReason: campaigns.pauseReason,
        listId: campaigns.listId,
        listName: contactLists.name,
        templateId: campaigns.templateId,
        templateName: messageTemplates.name,
        language: messageTemplates.language,
        templateStatus: messageTemplates.status,
        phoneNumberId: campaigns.phoneNumberId,
        displayPhone: phoneNumbers.displayPhoneNumber,
        variables: campaigns.variables,
        templateParams: campaigns.templateParams,
        audienceSize: campaigns.audienceSize,
        projectId: campaigns.projectId,
        templateBId: campaigns.templateBId,
        abSplit: campaigns.abSplit,
        scheduledAt: campaigns.scheduledAt,
        batchSize: campaigns.batchSize,
        batchIntervalMinutes: campaigns.batchIntervalMinutes,
        dailyCap: campaigns.dailyCap,
        windowStartHour: campaigns.windowStartHour,
        windowEndHour: campaigns.windowEndHour,
        messagePriceMillis: campaigns.messagePriceMillis,
        reservedMillis: campaigns.reservedMillis,
        chargedCount: campaigns.chargedCount,
        createdAt: campaigns.createdAt,
        startedAt: campaigns.startedAt,
        finishedAt: campaigns.completedAt,
      })
      .from(campaigns)
      .innerJoin(contactLists, eq(contactLists.id, campaigns.listId))
      .innerJoin(messageTemplates, eq(messageTemplates.id, campaigns.templateId))
      .innerJoin(phoneNumbers, eq(phoneNumbers.id, campaigns.phoneNumberId));
  }

  private async counts(tx: Tx, campaignId: string | null): Promise<Map<string, Counts>> {
    const rows = await tx.execute<{ campaign_id: string; status: string; n: number }>(sql`
      select campaign_id, status, count(*)::int as n from campaign_recipients
       ${campaignId ? sql`where campaign_id = ${campaignId}` : sql``}
       group by campaign_id, status`);
    const out = new Map<string, Counts>();
    for (const r of rows) {
      const c = out.get(r.campaign_id) ?? emptyCounts();
      const bucket = BUCKET[r.status];
      if (bucket) c[bucket] += r.n;
      c.total += r.n;
      out.set(r.campaign_id, c);
    }
    return out;
  }

  private view(r: Awaited<ReturnType<CampaignsService['baseQuery']>>[number], counts?: Counts) {
    const c = counts ?? emptyCounts();
    if (r.status === 'draft') c.total = r.audienceSize ?? 0;
    return { ...r, counts: c };
  }

  private async load(tx: Tx, campaignId: string) {
    const [row] = await this.baseQuery(tx).where(eq(campaigns.id, campaignId));
    if (!row) throw new NotFoundException('Campanha não encontrada');
    const counts = await this.counts(tx, campaignId);
    const numbers = [
      ...(await tx.execute<{
        phone_number_id: string;
        display_phone: string | null;
        cap: number | null;
        status: 'active' | 'paused';
        pause_reason: string | null;
        total: number;
        pending: number;
      }>(sql`
        select n.phone_number_id, p.display_phone_number as display_phone, n.cap, n.status,
               n.pause_reason,
               (select count(*)::int from campaign_recipients r
                 where r.campaign_id = n.campaign_id and r.phone_number_id = n.phone_number_id) as total,
               (select count(*)::int from campaign_recipients r
                 where r.campaign_id = n.campaign_id and r.phone_number_id = n.phone_number_id
                   and r.status in ('pending', 'sending')) as pending
          from campaign_numbers n join phone_numbers p on p.id = n.phone_number_id
         where n.campaign_id = ${campaignId}
         order by p.display_phone_number`)),
    ].map((n) => ({
      phoneNumberId: n.phone_number_id,
      displayPhone: n.display_phone,
      cap: n.cap,
      status: n.status,
      pauseReason: n.pause_reason,
      total: n.total,
      pending: n.pending,
    }));
    let templateBName: string | null = null;
    if (row.templateBId) {
      const [b] = await tx
        .select({ name: messageTemplates.name })
        .from(messageTemplates)
        .where(eq(messageTemplates.id, row.templateBId));
      templateBName = b?.name ?? null;
    }
    return { ...this.view(row, counts.get(campaignId)), numbers, templateBName };
  }

  private async lock(tx: Tx, campaignId: string) {
    const [c] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId)).for('update');
    if (!c) throw new NotFoundException('Campanha não encontrada');
    return c;
  }

  private async phone(tx: Tx, phoneNumberId: string) {
    const [p] = await tx
      .select({
        id: phoneNumbers.id,
        wabaId: phoneNumbers.wabaId,
        status: phoneNumbers.status,
        displayPhone: phoneNumbers.displayPhoneNumber,
        connectionStatus: metaConnections.status,
      })
      .from(phoneNumbers)
      .innerJoin(whatsappAccounts, eq(whatsappAccounts.id, phoneNumbers.wabaId))
      .leftJoin(metaConnections, eq(metaConnections.id, whatsappAccounts.connectionId))
      .where(eq(phoneNumbers.id, phoneNumberId));
    if (!p) throw new AppError(HttpStatus.NOT_FOUND, 'phone_not_found', 'Número não encontrado');
    return p;
  }

  private async template(tx: Tx, templateId: string) {
    const [t] = await tx.select().from(messageTemplates).where(eq(messageTemplates.id, templateId));
    if (!t) throw new AppError(HttpStatus.NOT_FOUND, 'template_not_found', 'Modelo não encontrado');
    return t;
  }

  /** O mesmo modelo (nome + idioma) na WABA do número; precisa existir lá. */
  private async templateOn(
    tx: Tx,
    tpl: typeof messageTemplates.$inferSelect,
    phone: { wabaId: string; displayPhone: string | null },
  ) {
    if (tpl.wabaId === phone.wabaId) return tpl;
    const [t] = await tx
      .select()
      .from(messageTemplates)
      .where(
        and(
          eq(messageTemplates.wabaId, phone.wabaId),
          eq(messageTemplates.name, tpl.name),
          eq(messageTemplates.language, tpl.language),
        ),
      );
    if (!t) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'template_phone_mismatch',
        `O modelo "${tpl.name}" (${tpl.language}) não existe na conta de WhatsApp do número ${phone.displayPhone ?? ''}. Crie o modelo nessa conta ou escolha outro número.`,
      );
    }
    return t;
  }

  private checkTemplate(
    tpl: typeof messageTemplates.$inferSelect,
    variables: Record<string, CampaignVariable>,
    params: TemplateParams = {},
  ) {
    if (tpl.status !== 'APPROVED') {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'template_not_approved',
        `O modelo "${tpl.name}" não está aprovado pela Meta (status: ${tpl.status})`,
      );
    }
    const a = analyzeTemplate(tpl.components, tpl.parameterFormat, tpl.category);
    if (a.unsupported) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'template_not_supported', a.unsupported);
    }
    const missing = a.placeholders.filter((p) => {
      const v = variables[p];
      if (!v) return true;
      if (v.source === 'fixed') return !v.value?.trim();
      if (v.source === 'attribute') return !v.value?.trim();
      return false;
    });
    if (missing.length) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'variables_missing',
        `Preencha as variáveis do modelo: ${missing.map((m) => `{{${m}}}`).join(', ')}`,
        { missing, placeholders: a.placeholders },
      );
    }
    const extra = paramsErrors(a, params);
    if (Object.keys(extra).length) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'template_params_missing',
        `${Object.values(extra)[0]} (modelo "${tpl.name}")`,
        { fields: extra },
      );
    }
  }

  private badState(status: CampaignStatus, action: string) {
    return new AppError(
      HttpStatus.CONFLICT,
      'invalid_campaign_state',
      `Não é possível ${action} uma campanha com status "${status}"`,
    );
  }

  /** D-20: o primeiro disparo (e todos os seguintes) exige a empresa aprovada pela plataforma. */
  private async requireApproved(tenantId: string) {
    const [t] = await this.handle.db
      .select({ approvalStatus: tenants.approvalStatus })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!t) throw new NotFoundException('Cliente não encontrado');
    if (t.approvalStatus !== 'approved') {
      throw new AppError(
        HttpStatus.CONFLICT,
        'tenant_not_approved',
        'Sua empresa ainda está em análise. O disparo libera assim que for aprovada.',
      );
    }
  }

  private async requireTenant(tenantId: string) {
    const [t] = await this.handle.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!t) throw new NotFoundException('Cliente não encontrado');
  }
}
