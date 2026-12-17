import { createHash } from 'node:crypto';
import { type DbHandle, orm, type Tx, withTenant } from '@bm/db';
import type { MetaClient } from '@bm/meta-client';
import { decryptSecret, type KeyProvider } from '@bm/shared';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DB, KEY_PROVIDER, META_CLIENT } from '../core/tokens';
import { notifyInbox } from './inbox-ingest';
import { MediaStore } from './media-store';

const { sql } = orm;
/** O ID de mídia de webhook vale 7 dias (docs/10 §15): depois disso não adianta tentar. */
const GIVE_UP_AFTER_MS = 7 * 24 * 3600 * 1000;
const MAX_BACKOFF_MIN = 360;

/** Baixa a mídia recebida assim que chega e guarda no MediaStore. */
@Injectable()
export class MediaWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('MediaWorker');
  readonly store: MediaStore;
  private timer?: NodeJS.Timeout;
  private running?: Promise<unknown>;
  private stopped = false;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(META_CLIENT) private readonly meta: MetaClient,
  ) {
    this.store = new MediaStore(config.INBOX_MEDIA_DIR);
  }

  onApplicationBootstrap() {
    if (!this.config.INBOX_MEDIA_WORKER_ENABLED) return;
    const tick = () => {
      if (this.stopped) return;
      this.running = this.drainOnce()
        .catch((err) => this.logger.error(`falha no ciclo: ${(err as Error).message}`))
        .finally(() => {
          if (!this.stopped)
            this.timer = setTimeout(tick, this.config.INBOX_MEDIA_WORKER_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, this.config.INBOX_MEDIA_WORKER_INTERVAL_MS);
  }

  async onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  /** Processa até `limit` mídias vencidas. Devolve quantas tentou. */
  async drainOnce(limit = 10): Promise<number> {
    // reserva (lease de 10 min) para dois processos não baixarem a mesma mídia
    const jobs = await this.handle.db.execute<{ media_id: string; tenant_id: string }>(sql`
      update media_download_queue q set next_at = now() + interval '10 minutes'
       where q.media_id in (
         select media_id from media_download_queue where next_at <= now()
          order by next_at limit ${limit} for update skip locked)
      returning q.media_id, q.tenant_id`);
    for (const j of jobs) await this.one(j.tenant_id, j.media_id);
    return jobs.length;
  }

  private async one(tenantId: string, mediaId: string) {
    const info = await withTenant(this.handle.db, tenantId, async (tx) => {
      const [r] = [
        ...(await tx.execute<{
          meta_media_id: string | null;
          sha256: string | null;
          created_at: Date;
          token_enc: Buffer | null;
          app_secret_enc: Buffer | null;
        }>(sql`
          select m.meta_media_id, m.sha256, m.created_at,
                 mc.access_token_enc as token_enc, mc.app_secret_enc
            from inbox_media m
            join inbox_messages im on im.media_id = m.id
            join conversations c on c.id = im.conversation_id
            join phone_numbers p on p.id = c.phone_number_id
            join whatsapp_accounts w on w.id = p.waba_id
            left join meta_connections mc on mc.id = w.connection_id and mc.status = 'active'
           where m.id = ${mediaId}
           limit 1`)),
      ];
      return r;
    });
    if (!info) {
      await this.handle.db.execute(
        sql`delete from media_download_queue where media_id = ${mediaId}`,
      );
      return;
    }
    try {
      if (!info.meta_media_id) throw new Error('mídia sem id da Meta');
      if (!info.token_enc) throw new Error('conexão com a Meta inativa');
      const api = this.meta.withToken(
        await decryptSecret(Buffer.from(info.token_enc), this.keys),
        info.app_secret_enc
          ? await decryptSecret(Buffer.from(info.app_secret_enc), this.keys)
          : undefined,
      );
      const meta = await api.getMedia(info.meta_media_id);
      if (meta.fileSize > this.config.INBOX_MEDIA_MAX_BYTES) {
        throw new Error(`mídia acima do limite (${meta.fileSize} bytes)`);
      }
      const data = await api.downloadMedia(meta.url, this.config.INBOX_MEDIA_MAX_BYTES);
      const expected = info.sha256 ?? meta.sha256;
      const got = createHash('sha256').update(data).digest('hex');
      if (expected && expected !== got) throw new Error('sha256 diferente do informado pela Meta');
      const key = await this.store.put(tenantId, mediaId, data);
      await withTenant(this.handle.db, tenantId, async (tx) => {
        await tx.execute(sql`
          update inbox_media set status = 'stored', storage_key = ${key}, size_bytes = ${data.length},
                 sha256 = coalesce(sha256, ${got}), mime_type = coalesce(nullif(mime_type, 'application/octet-stream'), ${meta.mimeType}),
                 error = null, updated_at = now()
           where id = ${mediaId}`);
        await tx.execute(sql`delete from media_download_queue where media_id = ${mediaId}`);
        await this.notify(tx, mediaId, tenantId);
      });
    } catch (err) {
      const reason = (err as Error).message.slice(0, 300);
      const expired = Date.now() - new Date(info.created_at).getTime() > GIVE_UP_AFTER_MS;
      await withTenant(this.handle.db, tenantId, async (tx) => {
        if (expired) {
          await tx.execute(sql`
            update inbox_media set status = 'failed', error = ${reason}, updated_at = now()
             where id = ${mediaId}`);
          await tx.execute(sql`delete from media_download_queue where media_id = ${mediaId}`);
          await this.notify(tx, mediaId, tenantId);
        } else {
          await tx.execute(sql`
            update inbox_media set error = ${reason}, updated_at = now() where id = ${mediaId}`);
          await tx.execute(sql`
            update media_download_queue
               set attempts = attempts + 1,
                   next_at = now() + least(power(2, attempts), ${MAX_BACKOFF_MIN}) * interval '1 minute'
             where media_id = ${mediaId}`);
        }
      });
      this.logger.warn(`mídia ${mediaId}: ${reason}${expired ? ' (desistiu)' : ''}`);
    }
  }

  private async notify(tx: Tx, mediaId: string, tenantId: string) {
    const [c] = [
      ...(await tx.execute<{ conversation_id: string }>(sql`
        select conversation_id from inbox_messages where media_id = ${mediaId} limit 1`)),
    ];
    if (c) await notifyInbox(tx, tenantId, c.conversation_id);
  }
}
