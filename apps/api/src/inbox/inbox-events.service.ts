import type { DbHandle } from '@bm/db';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { DB } from '../core/tokens';

export interface InboxEvent {
  conversationId: string;
}

/**
 * Eventos da caixa de entrada entre processos: `pg_notify('inbox')` na transação que muda a
 * conversa e um único LISTEN por processo, que repassa para os painéis da empresa (SSE).
 */
@Injectable()
export class InboxEvents implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('InboxEvents');
  private readonly subs = new Map<string, Set<(e: InboxEvent) => void>>();
  private stop?: () => Promise<void>;
  /** Streams SSE abertos (fechados no desligamento, senão o servidor espera por eles). */
  private readonly streams = new Set<() => void>();

  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async onModuleInit() {
    const res = await this.handle.sql.listen('inbox', (raw) => {
      try {
        const { t, c } = JSON.parse(raw) as { t: string; c: string };
        for (const fn of this.subs.get(t) ?? []) fn({ conversationId: c });
      } catch (err) {
        this.logger.warn(`evento inválido da caixa: ${(err as Error).message}`);
      }
    });
    this.stop = () => res.unlisten();
  }

  async onModuleDestroy() {
    for (const close of [...this.streams]) close();
    await this.stop?.().catch(() => undefined);
  }

  /** Registra um stream aberto; `close` é chamado no desligamento. Devolve o cancelamento. */
  track(close: () => void): () => void {
    this.streams.add(close);
    return () => this.streams.delete(close);
  }

  subscribe(tenantId: string, fn: (e: InboxEvent) => void): () => void {
    let set = this.subs.get(tenantId);
    if (!set) {
      set = new Set();
      this.subs.set(tenantId, set);
    }
    set.add(fn);
    return () => {
      set.delete(fn);
      if (!set.size) this.subs.delete(tenantId);
    };
  }
}
