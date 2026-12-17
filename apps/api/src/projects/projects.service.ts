import {
  campaigns,
  contactLists,
  type DbHandle,
  messageTemplates,
  orm,
  phoneNumbers,
  projects,
  type Tx,
  tenants,
  withTenant,
} from '@bm/db';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { RequestContext } from '../common/request-context';
import { AuditService } from '../core/audit.service';
import { DB } from '../core/tokens';

const { and, asc, eq, inArray, sql } = orm;

export const PROJECT_ITEM_KINDS = ['phone_number', 'list', 'template', 'campaign'] as const;
export type ProjectItemKind = (typeof PROJECT_ITEM_KINDS)[number];

const TABLES = {
  phone_number: phoneNumbers,
  list: contactLists,
  template: messageTemplates,
  campaign: campaigns,
} as const;

/** Projetos: pastas para organizar números, listas, modelos e disparos da empresa (D-22). */
@Injectable()
export class ProjectsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const rows = await tx.select().from(projects).orderBy(asc(projects.name));
      const counts = await tx.execute<{ project_id: string; kind: ProjectItemKind; n: number }>(sql`
        select project_id, 'phone_number' as kind, count(*)::int as n from phone_numbers where project_id is not null group by 1
        union all select project_id, 'list', count(*)::int from contact_lists where project_id is not null group by 1
        union all select project_id, 'template', count(*)::int from message_templates where project_id is not null group by 1
        union all select project_id, 'campaign', count(*)::int from campaigns where project_id is not null group by 1`);
      return {
        data: rows.map(({ tenantId: _t, ...p }) => {
          const items = { phone_number: 0, list: 0, template: 0, campaign: 0 };
          for (const c of counts) if (c.project_id === p.id) items[c.kind] = c.n;
          return { ...p, items };
        }),
      };
    });
  }

  async create(tenantId: string, input: { name: string; color?: string }, ctx: RequestContext) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [row] = await tx
        .insert(projects)
        .values({ tenantId, name: input.name, ...(input.color ? { color: input.color } : {}) })
        .returning();
      if (!row) throw new Error('insert sem retorno');
      await this.audit.record(
        ctx,
        { action: 'project.create', entityType: 'project', entityId: row.id, tenantId, after: row },
        tx,
      );
      const { tenantId: _t, ...rest } = row;
      return rest;
    });
  }

  async update(
    tenantId: string,
    projectId: string,
    patch: { name?: string; color?: string },
    ctx: RequestContext,
  ) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const before = await this.load(tx, projectId);
      const [after] = await tx
        .update(projects)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(projects.id, projectId))
        .returning();
      await this.audit.record(
        ctx,
        {
          action: 'project.update',
          entityType: 'project',
          entityId: projectId,
          tenantId,
          before,
          after,
        },
        tx,
      );
      const { tenantId: _t, ...rest } = after ?? before;
      return rest;
    });
  }

  /** Exclui o projeto; os itens ficam, só perdem o vínculo (FK on delete set null). */
  async remove(tenantId: string, projectId: string, ctx: RequestContext) {
    await withTenant(this.handle.db, tenantId, async (tx) => {
      const before = await this.load(tx, projectId);
      await tx.delete(projects).where(eq(projects.id, projectId));
      await this.audit.record(
        ctx,
        { action: 'project.delete', entityType: 'project', entityId: projectId, tenantId, before },
        tx,
      );
    });
  }

  /** Coloca os itens no projeto (ou tira, com projectId null). Item de outra empresa → 404. */
  async assign(
    tenantId: string,
    projectId: string | null,
    kind: ProjectItemKind,
    ids: string[],
    ctx: RequestContext,
  ) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      if (projectId) await this.load(tx, projectId);
      const table = TABLES[kind];
      const unique = [...new Set(ids)];
      // RLS já esconde itens de outras empresas; o filtro por tenant é a segunda camada
      const updated = await tx
        .update(table)
        .set({ projectId })
        .where(and(eq(table.tenantId, tenantId), inArray(table.id, unique)))
        .returning({ id: table.id });
      if (updated.length !== unique.length) {
        throw new NotFoundException('Algum item não foi encontrado nesta empresa');
      }
      await this.audit.record(
        ctx,
        {
          action: 'project.assign',
          entityType: 'project',
          entityId: projectId ?? undefined,
          tenantId,
          after: { kind, ids: unique, projectId },
        },
        tx,
      );
      return { updated: updated.length };
    });
  }

  private async load(tx: Tx, projectId: string) {
    const [row] = await tx.select().from(projects).where(eq(projects.id, projectId)).for('update');
    if (!row) throw new NotFoundException('Projeto não encontrado');
    return row;
  }

  private async requireTenant(tenantId: string) {
    const [t] = await this.handle.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!t) throw new NotFoundException('Empresa não encontrada');
  }
}
