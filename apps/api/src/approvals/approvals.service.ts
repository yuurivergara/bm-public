import { type DbHandle, orm, tenantMembers, tenants, users, withTenant } from '@bm/db';
import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from '../core/audit.service';
import { DB } from '../core/tokens';
import { MailService, mailHtml } from '../mail/mail.service';

const { and, asc, desc, eq, inArray } = orm;

export interface CompanyProfile {
  legalName: string;
  cnpj: string;
  website?: string | null;
  segment: string;
  contactsOrigin: string;
  monthlyVolume: string;
  contactPhone?: string | null;
}

const profileColumns = {
  id: tenants.id,
  name: tenants.name,
  legalName: tenants.legalName,
  cnpj: tenants.cnpj,
  website: tenants.website,
  segment: tenants.segment,
  contactsOrigin: tenants.contactsOrigin,
  monthlyVolume: tenants.monthlyVolume,
  contactName: tenants.contactName,
  contactEmail: tenants.contactEmail,
  contactPhone: tenants.contactPhone,
  approvalStatus: tenants.approvalStatus,
  approvalNote: tenants.approvalNote,
  submittedAt: tenants.submittedAt,
  approvedAt: tenants.approvedAt,
  createdAt: tenants.createdAt,
};

/**
 * Análise da empresa antes do 1º disparo (D-20): o cliente envia o perfil (CNPJ, site, origem
 * dos contatos, volume) e a equipe da plataforma aprova ou recusa com motivo.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  async profile(tenantId: string) {
    const [row] = await this.handle.db
      .select(profileColumns)
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!row) throw new NotFoundException('Empresa não encontrada');
    return row;
  }

  async submit(tenantId: string, input: CompanyProfile, ctx: RequestContext) {
    return this.handle.db.transaction(async (tx) => {
      const [before] = await tx
        .select(profileColumns)
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('update');
      if (!before) throw new NotFoundException('Empresa não encontrada');
      if (input.cnpj !== before.cnpj) {
        const [dup] = await tx
          .select({ id: tenants.id })
          .from(tenants)
          .where(eq(tenants.cnpj, input.cnpj));
        if (dup) {
          throw new AppError(
            HttpStatus.CONFLICT,
            'cnpj_taken',
            'Este CNPJ já está cadastrado em outra conta. Fale com o suporte.',
          );
        }
      }
      // Empresa aprovada que edita o perfil continua aprovada; rascunho/recusada vai para análise.
      const resubmit = before.approvalStatus !== 'approved';
      const [after] = await tx
        .update(tenants)
        .set({
          legalName: input.legalName,
          cnpj: input.cnpj,
          website: input.website ?? null,
          segment: input.segment,
          contactsOrigin: input.contactsOrigin,
          monthlyVolume: input.monthlyVolume,
          contactPhone: input.contactPhone ?? before.contactPhone,
          ...(resubmit ? { approvalStatus: 'submitted' as const, submittedAt: new Date() } : {}),
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, tenantId))
        .returning(profileColumns);
      await this.audit.record(
        ctx,
        {
          action: resubmit ? 'company.submitted' : 'company.profile_updated',
          entityType: 'tenant',
          entityId: tenantId,
          tenantId,
          before,
          after,
        },
        tx,
      );
      return after;
    });
  }

  list(status: 'submitted' | 'approved' | 'rejected' | 'draft') {
    return this.handle.db
      .select(profileColumns)
      .from(tenants)
      .where(eq(tenants.approvalStatus, status))
      .orderBy(status === 'submitted' ? asc(tenants.submittedAt) : desc(tenants.updatedAt));
  }

  async decide(
    tenantId: string,
    decision: 'approved' | 'rejected',
    note: string | undefined,
    ctx: RequestContext,
  ) {
    const after = await this.handle.db.transaction(async (tx) => {
      const [before] = await tx
        .select(profileColumns)
        .from(tenants)
        .where(eq(tenants.id, tenantId))
        .for('update');
      if (!before) throw new NotFoundException('Empresa não encontrada');
      if (before.approvalStatus !== 'submitted' && decision === 'approved' && !before.cnpj) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'profile_incomplete',
          'A empresa ainda não enviou os dados (CNPJ, origem dos contatos).',
        );
      }
      const [row] = await tx
        .update(tenants)
        .set({
          approvalStatus: decision,
          approvalNote: note ?? null,
          approvedAt: decision === 'approved' ? new Date() : null,
          approvedBy: decision === 'approved' ? (ctx.userId ?? null) : null,
          // aprovada sai de "onboarding" para "active"
          ...(decision === 'approved' && before.approvalStatus !== 'approved'
            ? { status: 'active' as const }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(tenants.id, tenantId))
        .returning(profileColumns);
      await this.audit.record(
        ctx,
        {
          action: decision === 'approved' ? 'company.approved' : 'company.rejected',
          entityType: 'tenant',
          entityId: tenantId,
          tenantId,
          before: { approvalStatus: before.approvalStatus },
          after: { approvalStatus: decision, note },
        },
        tx,
      );
      return row;
    });
    await this.notifyOwners(tenantId, decision, note);
    return after;
  }

  private async notifyOwners(tenantId: string, decision: 'approved' | 'rejected', note?: string) {
    const owners = await withTenant(this.handle.db, tenantId, (tx) =>
      tx
        .select({ email: users.email, name: users.name })
        .from(tenantMembers)
        .innerJoin(users, eq(users.id, tenantMembers.userId))
        .where(
          and(
            eq(tenantMembers.tenantId, tenantId),
            inArray(tenantMembers.role, ['owner', 'admin']),
          ),
        ),
    );
    const link = `${this.config.PUBLIC_BASE_URL ?? ''}/app`;
    for (const o of owners) {
      const approved = decision === 'approved';
      const lines = approved
        ? ['Sua empresa foi aprovada. Os disparos já estão liberados no painel.', `Acesse: ${link}`]
        : [
            'Não conseguimos aprovar sua empresa ainda.',
            `Motivo: ${note ?? 'não informado'}`,
            `Corrija os dados em ${link} (Empresa) e envie de novo.`,
          ];
      await this.mail.send({
        to: o.email,
        subject: approved
          ? 'Sua empresa foi aprovada na Vendra'
          : 'Precisamos de um ajuste no seu cadastro',
        text: lines.join('\n\n'),
        html: mailHtml(approved ? 'Empresa aprovada' : 'Cadastro precisa de ajuste', lines),
      });
    }
  }
}
