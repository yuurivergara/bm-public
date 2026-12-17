import { type DbHandle, metaConnections, orm, type Tx, whatsappAccounts, withTenant } from '@bm/db';
import type { MetaClient } from '@bm/meta-client';
import { encryptSecret, type KeyProvider } from '@bm/shared';
import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { AuditService } from '../core/audit.service';
import { DB, KEY_PROVIDER, META_CLIENT } from '../core/tokens';
import { toAppError } from './assets.service';

const { eq, sql } = orm;

export interface StandbyInput {
  accessToken: string;
  appId?: string;
  appSecret?: string;
}

/**
 * Conexão reserva (f1-10): outro token do MESMO cliente para a MESMA conta do WhatsApp (por
 * exemplo, do app próprio dele). Quando a conexão principal cai (token inválido ou revogado), o
 * motor troca para a reserva sem parar os disparos. Não é rodízio de contas nem de números.
 */
@Injectable()
export class StandbyService {
  private readonly logger = new Logger(StandbyService.name);

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(META_CLIENT) private readonly meta: MetaClient,
    private readonly audit: AuditService,
  ) {}

  async set(tenantId: string, wabaId: string, input: StandbyInput, ctx: RequestContext) {
    const waba = await withTenant(this.handle.db, tenantId, async (tx) => {
      const [w] = await tx
        .select({
          id: whatsappAccounts.id,
          metaWabaId: whatsappAccounts.metaWabaId,
          connectionId: whatsappAccounts.connectionId,
        })
        .from(whatsappAccounts)
        .where(eq(whatsappAccounts.id, wabaId));
      return w;
    });
    if (!waba)
      throw new AppError(
        HttpStatus.NOT_FOUND,
        'waba_not_found',
        'Conta do WhatsApp não encontrada',
      );
    if (!waba.connectionId) {
      throw new AppError(
        HttpStatus.CONFLICT,
        'no_primary_connection',
        'Conecte a conta principal antes de cadastrar a reserva',
      );
    }
    // o token reserva precisa enxergar a MESMA conta e os mesmos números
    try {
      const api = this.meta.withToken(input.accessToken, input.appSecret);
      const w = await api.getWaba(waba.metaWabaId);
      if (w.id !== waba.metaWabaId) throw new Error('WABA diferente');
      await api.listPhoneNumbers(waba.metaWabaId);
    } catch (err) {
      const e = toAppError(err);
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'standby_no_access',
        `O token reserva não tem acesso a esta conta do WhatsApp: ${e.message}`,
      );
    }
    const tokenEnc = await encryptSecret(input.accessToken, this.keys);
    const appSecretEnc = input.appSecret ? await encryptSecret(input.appSecret, this.keys) : null;
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [old] = await tx
        .select({ standby: whatsappAccounts.standbyConnectionId })
        .from(whatsappAccounts)
        .where(eq(whatsappAccounts.id, wabaId))
        .for('update');
      const [conn] = await tx
        .insert(metaConnections)
        .values({
          tenantId,
          kind: 'system_user',
          method: 'manual',
          accessTokenEnc: tokenEnc,
          keyId: this.keys.keyId,
          tokenLast4: input.accessToken.slice(-4),
          status: 'active',
          lastValidatedAt: new Date(),
          metaAppId: input.appId ?? null,
          appSecretEnc,
          appSecretKeyId: appSecretEnc ? this.keys.keyId : null,
        })
        .returning({ id: metaConnections.id });
      if (!conn) throw new Error('falha ao gravar a conexão reserva');
      await tx
        .update(whatsappAccounts)
        .set({ standbyConnectionId: conn.id, updatedAt: new Date() })
        .where(eq(whatsappAccounts.id, wabaId));
      if (old?.standby) {
        await tx
          .update(metaConnections)
          .set({ status: 'revoked', updatedAt: new Date() })
          .where(eq(metaConnections.id, old.standby));
      }
      await this.audit.record(
        ctx,
        {
          action: 'waba.standby.set',
          entityType: 'whatsapp_account',
          entityId: wabaId,
          tenantId,
          after: {
            connectionId: conn.id,
            tokenLast4: input.accessToken.slice(-4),
            ownApp: !!input.appId,
          },
        },
        tx,
      );
      return { wabaId, standbyConnectionId: conn.id };
    });
  }

  async remove(tenantId: string, wabaId: string, ctx: RequestContext) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [w] = await tx
        .select({ standby: whatsappAccounts.standbyConnectionId })
        .from(whatsappAccounts)
        .where(eq(whatsappAccounts.id, wabaId))
        .for('update');
      if (!w)
        throw new AppError(
          HttpStatus.NOT_FOUND,
          'waba_not_found',
          'Conta do WhatsApp não encontrada',
        );
      if (!w.standby) return { wabaId, standbyConnectionId: null };
      await tx
        .update(whatsappAccounts)
        .set({ standbyConnectionId: null, updatedAt: new Date() })
        .where(eq(whatsappAccounts.id, wabaId));
      await tx
        .update(metaConnections)
        .set({ status: 'revoked', updatedAt: new Date() })
        .where(eq(metaConnections.id, w.standby));
      await this.audit.record(
        ctx,
        {
          action: 'waba.standby.remove',
          entityType: 'whatsapp_account',
          entityId: wabaId,
          tenantId,
          before: { connectionId: w.standby },
        },
        tx,
      );
      return { wabaId, standbyConnectionId: null };
    });
  }

  /**
   * Troca a conexão principal pela reserva (se ela estiver ativa). A antiga vira a reserva (fica
   * marcada como quebrada até o cliente reconectar). Devolve true se trocou.
   */
  async failover(
    tx: Tx,
    tenantId: string,
    wabaId: string,
    reason: string,
    from?: string,
  ): Promise<boolean> {
    const rows = [
      ...(await tx.execute<{ id: string; now_conn: string; old_conn: string }>(sql`
        update whatsapp_accounts w
           set connection_id = w.standby_connection_id, standby_connection_id = w.connection_id,
               updated_at = now()
          from meta_connections s
         where w.id = ${wabaId} and s.id = w.standby_connection_id and s.status = 'active'
           ${from ? sql`and w.connection_id = ${from}` : sql``}
        returning w.id, w.connection_id as now_conn, w.standby_connection_id as old_conn`)),
    ];
    if (!rows[0] && from) {
      // outro envio em paralelo já trocou: a principal atual está ativa e não é a que caiu
      const [cur] = [
        ...(await tx.execute<{ ok: boolean }>(sql`
          select (w.connection_id <> ${from} and mc.status = 'active') as ok
            from whatsapp_accounts w join meta_connections mc on mc.id = w.connection_id
           where w.id = ${wabaId}`)),
      ];
      return !!cur?.ok;
    }
    const r = rows[0];
    if (!r) return false;
    await this.audit.record(
      {},
      {
        action: 'waba.failover',
        entityType: 'whatsapp_account',
        entityId: wabaId,
        tenantId,
        before: { connectionId: r.old_conn },
        after: { connectionId: r.now_conn, reason },
      },
      tx,
    );
    this.logger.warn(
      `cliente ${tenantId}: conta ${wabaId} passou para a conexão reserva (${reason})`,
    );
    return true;
  }
}
