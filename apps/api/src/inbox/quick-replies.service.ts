import { type DbHandle, orm, withTenant } from '@bm/db';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { AuditService } from '../core/audit.service';
import { DB } from '../core/tokens';

const { sql } = orm;

type Row = {
  id: string;
  shortcut: string;
  body: string;
  updated_at: Date;
};
const view = (r: Row) => ({
  id: r.id,
  shortcut: r.shortcut,
  body: r.body,
  updatedAt: r.updated_at,
});

const taken = (err: unknown) => {
  const e = err as { code?: string; cause?: { code?: string } };
  if (e.code === '23505' || e.cause?.code === '23505') {
    return new AppError(
      HttpStatus.CONFLICT,
      'shortcut_taken',
      'Já existe uma resposta com esse atalho',
    );
  }
  return err;
};

/** Respostas rápidas da empresa (atalho "/pix" no campo de mensagem). */
@Injectable()
export class QuickRepliesService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
  ) {}

  list(tenantId: string) {
    return withTenant(this.handle.db, tenantId, async (tx) => ({
      data: [
        ...(await tx.execute<Row>(sql`
          select id, shortcut, body, updated_at from quick_replies order by shortcut`)),
      ].map(view),
    }));
  }

  async create(tenantId: string, input: { shortcut: string; body: string }, ctx: RequestContext) {
    try {
      return await withTenant(this.handle.db, tenantId, async (tx) => {
        const [r] = [
          ...(await tx.execute<Row>(sql`
            insert into quick_replies (tenant_id, shortcut, body, created_by)
            values (${tenantId}, ${input.shortcut}, ${input.body}, ${ctx.userId ?? null})
            returning id, shortcut, body, updated_at`)),
        ];
        const row = r as Row;
        await this.audit.record(
          ctx,
          {
            action: 'quick_reply.create',
            entityType: 'quick_reply',
            entityId: row.id,
            tenantId,
            after: { shortcut: row.shortcut },
          },
          tx,
        );
        return view(row);
      });
    } catch (err) {
      throw taken(err);
    }
  }

  async update(
    tenantId: string,
    id: string,
    input: { shortcut: string; body: string },
    ctx: RequestContext,
  ) {
    try {
      return await withTenant(this.handle.db, tenantId, async (tx) => {
        const [before] = [
          ...(await tx.execute<Row>(
            sql`select id, shortcut, body, updated_at from quick_replies where id = ${id}`,
          )),
        ];
        if (!before) {
          throw new AppError(
            HttpStatus.NOT_FOUND,
            'quick_reply_not_found',
            'Resposta não encontrada',
          );
        }
        const [r] = [
          ...(await tx.execute<Row>(sql`
            update quick_replies set shortcut = ${input.shortcut}, body = ${input.body}, updated_at = now()
             where id = ${id} returning id, shortcut, body, updated_at`)),
        ];
        await this.audit.record(
          ctx,
          {
            action: 'quick_reply.update',
            entityType: 'quick_reply',
            entityId: id,
            tenantId,
            before: { shortcut: before.shortcut },
            after: { shortcut: input.shortcut },
          },
          tx,
        );
        return view(r as Row);
      });
    } catch (err) {
      throw taken(err);
    }
  }

  async remove(tenantId: string, id: string, ctx: RequestContext) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [r] = [
        ...(await tx.execute<{ shortcut: string }>(sql`
          delete from quick_replies where id = ${id} returning shortcut`)),
      ];
      if (!r) {
        throw new AppError(
          HttpStatus.NOT_FOUND,
          'quick_reply_not_found',
          'Resposta não encontrada',
        );
      }
      await this.audit.record(
        ctx,
        {
          action: 'quick_reply.delete',
          entityType: 'quick_reply',
          entityId: id,
          tenantId,
          before: { shortcut: r.shortcut },
        },
        tx,
      );
      return { ok: true };
    });
  }
}
