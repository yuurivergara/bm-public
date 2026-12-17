import { Readable } from 'node:stream';
import { type DbHandle, orm, type Tx, withTenant } from '@bm/db';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { DB } from '../core/tokens';
import { TIME_ZONE } from './pacing';

const { sql } = orm;

export type Funnel = {
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
};

/** Linha de totais a partir dos status internos (aceito pela Meta conta como enviado). */
const funnelOf = (alias = '') => {
  const t = sql.raw(alias ? `${alias}.` : '');
  return sql`
  count(*) filter (where ${t}status in ('accepted','sent','delivered','read'))::int as sent,
  count(*) filter (where ${t}status in ('delivered','read'))::int as delivered,
  count(*) filter (where ${t}status = 'read')::int as read,
  count(*) filter (where ${t}replied_at is not null)::int as replied,
  count(*) filter (where ${t}status = 'failed')::int as failed`;
};

const pct = (a: number, b: number) => (b > 0 ? a / b : 0);
const p100 = (x: number) => `${Math.round(x * 100)}%`;

/**
 * Recomendações por regra (F1; a F5 troca por IA). Curtas, acionáveis e sem prometer resultado.
 */
export function recommend(r: {
  funnel: Funnel;
  uncertain: number;
  optOuts: number;
  failures: { code: number | null; message: string | null; n: number }[];
  variants: (Funnel & { variant: string; template: string | null })[];
}): string[] {
  const out: string[] = [];
  const { sent, delivered, read, replied, failed } = r.funnel;
  const attempted = sent + failed;
  if (attempted >= 20 && pct(failed, attempted) > 0.05) {
    const top = r.failures[0];
    out.push(
      `${p100(pct(failed, attempted))} das mensagens falharam${top ? `, principalmente por "${top.message ?? `código ${top.code}`}"` : ''}. Limpe a lista antes do próximo disparo.`,
    );
  }
  if (r.failures.some((f) => f.code === 131026 && f.n >= 5)) {
    out.push(
      'Vários contatos não têm WhatsApp ou não aceitam mensagens: eles foram marcados como inválidos e saem dos próximos disparos.',
    );
  }
  if (delivered >= 50 && pct(read, delivered) < 0.3) {
    out.push(
      `Só ${p100(pct(read, delivered))} leram. Teste outro horário ou um modelo com abertura mais direta (use o teste A/B).`,
    );
  }
  if (delivered >= 20 && pct(replied, delivered) >= 0.1) {
    out.push(
      `${p100(pct(replied, delivered))} responderam. Responda rápido: a janela de 24 h para conversar livremente começa na resposta.`,
    );
  }
  if (sent >= 50 && pct(r.optOuts, sent) > 0.02) {
    out.push(
      `${p100(pct(r.optOuts, sent))} pediram para sair. Reduza a frequência e confira a origem da lista: pedidos de saída derrubam a qualidade do número.`,
    );
  }
  const [a, b] = r.variants;
  if (a && b && a.delivered >= 30 && b.delivered >= 30) {
    const ra = pct(a.read, a.delivered);
    const rb = pct(b.read, b.delivered);
    if (Math.abs(ra - rb) >= 0.05) {
      const win = ra > rb ? a : b;
      out.push(
        `O modelo ${win.variant.toUpperCase()} (${win.template ?? '—'}) teve mais leituras (${p100(Math.max(ra, rb))} contra ${p100(Math.min(ra, rb))}). Use-o nos próximos disparos.`,
      );
    }
  }
  if (r.uncertain > 0) {
    out.push(
      `${r.uncertain} ${r.uncertain === 1 ? 'mensagem ficou incerta' : 'mensagens ficaram incertas'} (a Meta pode ter recebido). Reenvie só se tiver certeza de que não chegaram.`,
    );
  }
  return out;
}

@Injectable()
export class CampaignReportService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async campaign(tenantId: string, campaignId: string) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [c] = [
        ...(await tx.execute<{
          name: string;
          price: number;
          charged: number;
          reserved: string;
          template_a: string;
          template_b: string | null;
        }>(sql`
          select c.name, c.message_price_millis as price, c.charged_count as charged,
                 c.reserved_millis::text as reserved, ta.name as template_a, tb.name as template_b
            from campaigns c join message_templates ta on ta.id = c.template_id
            left join message_templates tb on tb.id = c.template_b_id
           where c.id = ${campaignId}`)),
      ];
      if (!c) throw new NotFoundException('Campanha não encontrada');
      const [funnel] = [
        ...(await tx.execute<Funnel & { uncertain: number; pending: number; total: number }>(sql`
          select ${funnelOf()},
                 count(*) filter (where status = 'uncertain')::int as uncertain,
                 count(*) filter (where status in ('pending','sending'))::int as pending,
                 count(*)::int as total
            from campaign_recipients where campaign_id = ${campaignId}`)),
      ];
      const failures = [
        ...(await tx.execute<{ code: number | null; message: string | null; n: number }>(sql`
          select error_code as code, min(error_message) as message, count(*)::int as n
            from campaign_recipients
           where campaign_id = ${campaignId} and status in ('failed', 'skipped')
           group by error_code order by n desc limit 10`)),
      ];
      const daily = [
        ...(await tx.execute<Funnel & { day: string }>(sql`
          select to_char(coalesce(sent_at, failed_at) at time zone ${TIME_ZONE}, 'YYYY-MM-DD') as day,
                 ${funnelOf()}
            from campaign_recipients
           where campaign_id = ${campaignId} and coalesce(sent_at, failed_at) is not null
           group by 1 order by 1`)),
      ];
      const byNumber = [
        ...(await tx.execute<
          Funnel & { phone_number_id: string; display_phone: string | null; pending: number }
        >(sql`
          select r.phone_number_id, p.display_phone_number as display_phone,
                 ${funnelOf('r')}, count(*) filter (where r.status in ('pending','sending'))::int as pending
            from campaign_recipients r left join phone_numbers p on p.id = r.phone_number_id
           where r.campaign_id = ${campaignId}
           group by r.phone_number_id, p.display_phone_number order by 2`)),
      ].map(({ phone_number_id, display_phone, ...f }) => ({
        phoneNumberId: phone_number_id,
        displayPhone: display_phone,
        ...f,
      }));
      const variants = c.template_b
        ? [
            ...(await tx.execute<Funnel & { variant: string }>(sql`
              select variant, ${funnelOf()} from campaign_recipients
               where campaign_id = ${campaignId} group by variant order by variant`)),
          ].map((v) => ({ ...v, template: v.variant === 'b' ? c.template_b : c.template_a }))
        : [];
      const optOuts = await this.optOuts(tx, campaignId);
      const f = funnel as Funnel & { uncertain: number; pending: number; total: number };
      return {
        name: c.name,
        funnel: f,
        rates: {
          delivered: pct(f.delivered, f.sent),
          read: pct(f.read, f.delivered),
          replied: pct(f.replied, f.delivered),
          failed: pct(f.failed, f.sent + f.failed),
        },
        failures,
        daily,
        byNumber,
        variants,
        optOuts,
        cost: {
          priceMillis: c.price,
          chargedCount: c.charged,
          chargedMillis: c.charged * c.price,
          reservedMillis: Number(c.reserved),
        },
        recommendations: recommend({
          funnel: f,
          uncertain: f.uncertain,
          optOuts,
          failures,
          variants,
        }),
      };
    });
  }

  /** Contatos que pediram para sair depois de receber este disparo. */
  private async optOuts(tx: Tx, campaignId: string) {
    const [r] = [
      ...(await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from campaign_recipients r
          join contacts c on c.id = r.contact_id
          join suppressions s on s.tenant_id = c.tenant_id and s.phone_hash = c.phone_hash
         where r.campaign_id = ${campaignId} and r.sent_at is not null and s.created_at >= r.sent_at`)),
    ];
    return r?.n ?? 0;
  }

  /** Um número nos últimos `days` dias: série diária, totais e falhas, somando as campanhas. */
  async number(tenantId: string, phoneId: string, days: number) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [p] = [
        ...(await tx.execute<{ display_phone: string | null }>(sql`
          select display_phone_number as display_phone from phone_numbers where id = ${phoneId}`)),
      ];
      if (!p) throw new NotFoundException('Número não encontrado');
      const since = sql`now() - make_interval(days => ${days})`;
      const [totals] = [
        ...(await tx.execute<Funnel>(sql`
          select ${funnelOf()} from campaign_recipients
           where phone_number_id = ${phoneId} and coalesce(sent_at, failed_at) > ${since}`)),
      ];
      const daily = [
        ...(await tx.execute<Funnel & { day: string }>(sql`
          select to_char(coalesce(sent_at, failed_at) at time zone ${TIME_ZONE}, 'YYYY-MM-DD') as day,
                 ${funnelOf()}
            from campaign_recipients
           where phone_number_id = ${phoneId} and coalesce(sent_at, failed_at) > ${since}
           group by 1 order by 1`)),
      ];
      const failures = [
        ...(await tx.execute<{ code: number | null; message: string | null; n: number }>(sql`
          select error_code as code, min(error_message) as message, count(*)::int as n
            from campaign_recipients
           where phone_number_id = ${phoneId} and status = 'failed' and failed_at > ${since}
           group by error_code order by n desc limit 10`)),
      ];
      return { displayPhone: p.display_phone, days, totals, daily, failures };
    });
  }

  /** CSV dos destinatários (dados do próprio cliente), em lotes para não carregar tudo na memória. */
  exportCsv(tenantId: string, campaignId: string): Readable {
    const handle = this.handle;
    const STATUS: Record<string, string> = {
      pending: 'na fila',
      sending: 'enviando',
      accepted: 'enviada',
      sent: 'enviada',
      delivered: 'entregue',
      read: 'lida',
      failed: 'falhou',
      skipped: 'pulada',
      uncertain: 'incerta',
      cancelled: 'não enviada',
    };
    const cell = (v: unknown) => {
      const s =
        v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v);
      // evita fórmula no Excel (CSV injection) e escapa aspas
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    async function* rows() {
      yield `﻿${['telefone', 'nome', 'status', 'variante', 'numero', 'enviada_em', 'entregue_em', 'lida_em', 'respondeu_em', 'erro'].join(';')}\n`;
      let after = 0;
      for (;;) {
        const batch = await withTenant(handle.db, tenantId, (tx) =>
          tx.execute<{
            id: number;
            phone: string;
            name: string | null;
            status: string;
            variant: string;
            number: string | null;
            sent_at: Date | null;
            delivered_at: Date | null;
            read_at: Date | null;
            replied_at: Date | null;
            error: string | null;
          }>(sql`
            select r.id, c.phone_e164 as phone, c.name, r.status, r.variant,
                   p.display_phone_number as number, r.sent_at, r.delivered_at, r.read_at,
                   r.replied_at, r.error_message as error
              from campaign_recipients r join contacts c on c.id = r.contact_id
              left join phone_numbers p on p.id = r.phone_number_id
             where r.campaign_id = ${campaignId} and r.id > ${after}
             order by r.id limit 5000`),
        );
        const list = [...batch];
        if (!list.length) return;
        yield `${list
          .map((r) =>
            [
              r.phone.replace(/\D/g, ''),
              r.name,
              STATUS[r.status] ?? r.status,
              r.variant.toUpperCase(),
              r.number,
              r.sent_at,
              r.delivered_at,
              r.read_at,
              r.replied_at,
              r.error,
            ]
              .map(cell)
              .join(';'),
          )
          .join('\n')}\n`;
        after = Number(list[list.length - 1]?.id);
      }
    }
    return Readable.from(rows());
  }
}
