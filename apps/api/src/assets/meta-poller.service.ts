import {
  type DbHandle,
  messageTemplates,
  metaConnections,
  orm,
  tenants,
  whatsappAccounts,
  withTenant,
} from '@bm/db';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';

const { and, eq, inArray, isNull, ne } = orm;

import { APP_CONFIG, type AppConfig } from '../config/config';
import { DB } from '../core/tokens';
import { TemplatesService } from '../templates/templates.service';
import { AssetsService } from './assets.service';

/** Templates em análise na Meta: consultados a cada ciclo até sair o resultado. */
const PENDING_TEMPLATE_STATUSES = ['PENDING', 'IN_APPEAL'];
/** Sincronização completa (templates + ativos: qualidade, limites, token vencido). */
const FULL_SYNC_EVERY_MS = 6 * 60 * 60_000;

/**
 * Consulta periódica na Meta para as WABAs conectadas pelo app da plataforma. Necessária quando o
 * webhook vem por desvio (docs/10 §14): templates (status/qualidade) e conta (account_update etc.)
 * não aceitam desvio e continuam indo para a URL do app, que é de outro produto.
 */
@Injectable()
export class MetaPoller implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('MetaPoller');
  private timer?: NodeJS.Timeout;
  private running?: Promise<unknown>;
  private stopped = false;
  private readonly lastFullSync = new Map<string, number>();

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly assets: AssetsService,
    private readonly templates: TemplatesService,
  ) {}

  get enabled(): boolean {
    return this.config.META_POLLER_ENABLED ?? Boolean(this.config.META_WEBHOOK_OVERRIDE_URL);
  }

  onApplicationBootstrap() {
    if (!this.enabled) return;
    const tick = () => {
      if (this.stopped) return;
      this.running = this.tick()
        .catch((err) => this.logger.error(`falha no ciclo: ${(err as Error).message}`))
        .finally(() => {
          if (!this.stopped) this.timer = setTimeout(tick, this.config.META_POLLER_INTERVAL_MS);
        });
    };
    this.timer = setTimeout(tick, this.config.META_POLLER_INTERVAL_MS);
  }

  async onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  /** Um ciclo. Devolve os clientes sincronizados (para testes e logs). */
  async tick(now = Date.now()): Promise<{ templates: string[]; assets: string[] }> {
    const done = { templates: [] as string[], assets: [] as string[] };
    const active = await this.handle.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(ne(tenants.status, 'offboarded'));

    for (const { id: tenantId } of active) {
      if (this.stopped) break;
      const state = await withTenant(this.handle.db, tenantId, async (tx) => {
        const wabas = await tx
          .select({ id: whatsappAccounts.id })
          .from(whatsappAccounts)
          .innerJoin(metaConnections, eq(metaConnections.id, whatsappAccounts.connectionId))
          .where(and(eq(metaConnections.status, 'active'), isNull(metaConnections.appSecretEnc)));
        if (!wabas.length) return null;
        const [pending] = await tx
          .select({ id: messageTemplates.id })
          .from(messageTemplates)
          .where(
            and(
              inArray(
                messageTemplates.wabaId,
                wabas.map((w) => w.id),
              ),
              inArray(messageTemplates.status, PENDING_TEMPLATE_STATUSES),
            ),
          )
          .limit(1);
        return { pending: Boolean(pending) };
      });
      if (!state) continue;

      const full = now - (this.lastFullSync.get(tenantId) ?? 0) >= FULL_SYNC_EVERY_MS;
      try {
        if (state.pending || full) {
          await this.templates.sync(tenantId, {});
          done.templates.push(tenantId);
        }
        if (full) {
          await this.assets.sync(tenantId, {});
          done.assets.push(tenantId);
          this.lastFullSync.set(tenantId, now);
        }
      } catch (err) {
        this.logger.warn(`cliente ${tenantId}: ${(err as Error).message}`);
      }
    }
    return done;
  }
}
