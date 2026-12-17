import { orm, type Tx } from '@bm/db';
import { HttpStatus } from '@nestjs/common';
import { AppError } from '../common/http';

const { sql } = orm;

/** Status que a Meta aceitou: é o que a empresa paga (D-18). Incertas e falhas não. */
export const CHARGED_STATUSES = ['accepted', 'sent', 'delivered', 'read'] as const;

const brl = (millis: number) =>
  (millis / 1000).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Trava da carteira por empresa (a mesma do ajuste manual em BillingService). */
export async function lockWallet(tx: Tx, tenantId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wallet:${tenantId}`}))`);
}

export async function walletBalance(tx: Tx, tenantId: string): Promise<number> {
  const [r] = [
    ...(await tx.execute<{ total: string }>(sql`
      select coalesce(sum(amount_millis), 0)::text as total from wallet_ledger where tenant_id = ${tenantId}`)),
  ];
  return Number(r?.total ?? 0);
}

/**
 * Preço por mensagem da empresa: o do plano da assinatura (teste ou ativa). Sem plano, empresa
 * de cliente (cadastro self-service) não dispara; empresa só da equipe (operação antiga) é grátis.
 */
export async function messagePrice(tx: Tx, tenantId: string): Promise<number> {
  const [plan] = [
    ...(await tx.execute<{ price: number }>(sql`
      select p.message_price_millis as price
        from subscriptions s join plans p on p.id = s.plan_id
       where s.tenant_id = ${tenantId} and s.status in ('trial', 'active')`)),
  ];
  if (plan) return Number(plan.price);
  const [customer] = [
    ...(await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from tenant_members m join users u on u.id = m.user_id
       where m.tenant_id = ${tenantId} and u.kind = 'customer'`)),
  ];
  if (customer?.n) {
    throw new AppError(
      HttpStatus.CONFLICT,
      'no_plan',
      'Sua conta ainda não tem um plano ativo. Fale com a gente para escolher o plano e liberar os disparos.',
    );
  }
  return 0;
}

/**
 * Reserva na carteira `count` mensagens ao preço congelado da campanha. Sem saldo → 409 com o
 * quanto falta. Chame dentro da transação que muda o status da campanha.
 */
export async function reserveForCampaign(
  tx: Tx,
  tenantId: string,
  campaign: { id: string; name: string; priceMillis: number },
  count: number,
) {
  const amount = count * campaign.priceMillis;
  if (amount <= 0) return 0;
  await lockWallet(tx, tenantId);
  const balance = await walletBalance(tx, tenantId);
  if (balance < amount) {
    throw new AppError(
      HttpStatus.CONFLICT,
      'insufficient_balance',
      `Saldo insuficiente: o disparo custa ${brl(amount)} e a carteira tem ${brl(balance)}. Faça uma recarga para continuar.`,
      { neededMillis: amount, balanceMillis: balance, missingMillis: amount - balance },
    );
  }
  await tx.execute(sql`
    insert into wallet_ledger (tenant_id, kind, amount_millis, campaign_id, note)
    values (${tenantId}, 'reserve', ${-amount}, ${campaign.id},
            ${`Reserva do disparo "${campaign.name}" (${count} mensagens)`})`);
  await tx.execute(sql`
    update campaigns set reserved_millis = reserved_millis + ${amount} where id = ${campaign.id}`);
  return amount;
}

/**
 * Acerto da campanha (idempotente): devolve a reserva em aberto e cobra as mensagens aceitas
 * pela Meta que ainda não foram cobradas. Roda ao concluir, cancelar ou finalizar.
 */
export async function settleCampaign(tx: Tx, tenantId: string, campaignId: string) {
  await lockWallet(tx, tenantId);
  const [c] = [
    ...(await tx.execute<{
      name: string;
      price: number;
      reserved: string;
      charged: number;
      accepted: number;
    }>(sql`
      select c.name, c.message_price_millis as price, c.reserved_millis::text as reserved,
             c.charged_count as charged,
             (select count(*)::int from campaign_recipients r
               where r.campaign_id = c.id
                 and r.status in ${sql.raw(`(${CHARGED_STATUSES.map((s) => `'${s}'`).join(',')})`)}) as accepted
        from campaigns c where c.id = ${campaignId} for update`)),
  ];
  if (!c) return;
  const reserved = Number(c.reserved);
  const toCharge = Math.max(0, c.accepted - c.charged);
  if (reserved > 0) {
    await tx.execute(sql`
      insert into wallet_ledger (tenant_id, kind, amount_millis, campaign_id, note)
      values (${tenantId}, 'release', ${reserved}, ${campaignId},
              ${`Devolução da reserva do disparo "${c.name}"`})`);
  }
  if (toCharge > 0 && c.price > 0) {
    await tx.execute(sql`
      insert into wallet_ledger (tenant_id, kind, amount_millis, campaign_id, note)
      values (${tenantId}, 'debit', ${-toCharge * c.price}, ${campaignId},
              ${`Disparo "${c.name}": ${toCharge} ${toCharge === 1 ? 'mensagem enviada' : 'mensagens enviadas'}`})`);
  }
  await tx.execute(sql`
    update campaigns set reserved_millis = 0, charged_count = greatest(charged_count, ${c.accepted})
     where id = ${campaignId}`);
}
