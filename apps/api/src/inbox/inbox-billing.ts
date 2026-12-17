import { type DbHandle, orm, type Tx, withTenant } from '@bm/db';
import { lockWallet } from '../campaigns/campaign-billing';
import { notifyInbox } from './inbox-ingest';

const { sql } = orm;

/** Envio sem resposta da Meta: pode ter saído. O painel avisa para não reenviar às cegas. */
export const UNCERTAIN_TEXT =
  'A Meta não respondeu a tempo: a mensagem pode ter saído. Confira com o contato antes de reenviar.';

/** Mensagem "enviando" há mais que isso: o processo caiu no meio do envio. */
export const STALE_SENDING_MINUTES = 10;

/**
 * Estorna o modelo cobrado por uma mensagem da caixa (como no disparo, D-18: só paga o que a Meta
 * aceitou e não recusou depois). Idempotente: um estorno por mensagem. Devolve se estornou.
 */
export async function refundInboxCharge(
  tx: Tx,
  tenantId: string,
  messageId: string,
  note: string,
): Promise<boolean> {
  await lockWallet(tx, tenantId);
  const rows = await tx.execute(sql`
    insert into wallet_ledger (tenant_id, kind, amount_millis, note, inbox_message_id)
    select d.tenant_id, 'adjust', -d.amount_millis, ${note}, d.inbox_message_id
      from wallet_ledger d
     where d.inbox_message_id = ${messageId} and d.kind = 'debit'
       and not exists (select 1 from wallet_ledger a
                        where a.inbox_message_id = d.inbox_message_id and a.kind = 'adjust')
    returning id`);
  return rows.length > 0;
}

/**
 * Mensagens presas em "enviando" (o processo caiu entre a reserva e a resposta da Meta) viram
 * incertas e o modelo é estornado. Varre todas as empresas; devolve quantas mudou.
 */
export async function sweepStaleSending(db: DbHandle['db']): Promise<number> {
  const tenants = await db.execute<{ id: string }>(sql`select id from tenants`);
  let total = 0;
  for (const t of tenants) {
    total += await withTenant(db, t.id, async (tx) => {
      const rows = [
        ...(await tx.execute<{ id: string; conversation_id: string }>(sql`
          update inbox_messages set status = 'uncertain', error_message = ${UNCERTAIN_TEXT}
           where direction = 'out' and status = 'sending'
             and created_at < now() - make_interval(mins => ${STALE_SENDING_MINUTES})
          returning id, conversation_id`)),
      ];
      for (const r of rows) {
        await refundInboxCharge(
          tx,
          t.id,
          r.id,
          'Estorno: envio pela caixa sem confirmação da Meta',
        );
      }
      for (const c of new Set(rows.map((r) => r.conversation_id))) {
        await notifyInbox(tx, t.id, c);
      }
      return rows.length;
    });
  }
  return total;
}
