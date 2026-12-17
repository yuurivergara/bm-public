import { type DbHandle, orm, withTenant } from '@bm/db';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/http';
import { DB } from '../core/tokens';
import { MediaWorker } from './media-worker.service';

const { sql } = orm;

/** Caixa de entrada (F2): conversas, mensagens, respostas e mídia, sempre com RLS. */
@Injectable()
export class InboxService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly media: MediaWorker,
  ) {}

  /** Arquivo de mídia guardado (recebido ou enviado). */
  async mediaFile(tenantId: string, mediaId: string) {
    const r = await withTenant(this.handle.db, tenantId, async (tx) => {
      const [m] = [
        ...(await tx.execute<{
          status: string;
          mime_type: string;
          filename: string | null;
          storage_key: string | null;
        }>(sql`
          select status, mime_type, filename, storage_key from inbox_media where id = ${mediaId}`)),
      ];
      return m;
    });
    if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'media_not_found', 'Arquivo não encontrado');
    if (r.status === 'failed') {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        'media_failed',
        'Não foi possível baixar este arquivo da Meta',
      );
    }
    if (r.status !== 'stored' || !r.storage_key) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        'media_pending',
        'O arquivo ainda está sendo baixado',
      );
    }
    const filename =
      (r.filename ?? 'arquivo')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9._-]+/g, '_')
        .slice(0, 100) || 'arquivo';
    return { mime: r.mime_type, filename, stream: this.media.store.open(r.storage_key) };
  }
}
