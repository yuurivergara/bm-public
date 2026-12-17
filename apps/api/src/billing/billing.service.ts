import {
  aiCreditLedger,
  contactLists,
  contacts,
  type DbHandle,
  messageTemplates,
  orm,
  phoneNumbers,
  plans,
  setTenantContext,
  subscriptions,
  type Tx,
  tenantMembers,
  tenants,
  walletLedger,
  withTenant,
} from '@bm/db';
import { PLAN_LIMIT_LABELS, type PlanLimitKey, type PlanLimits } from '@bm/shared';
import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { AuditService } from '../core/audit.service';
import { DB } from '../core/tokens';

const { and, asc, desc, eq, lt, ne, sql } = orm;

export interface PlanInput {
  code: string;
  name: string;
  description?: string | null;
  priceMillis: number;
  messagePriceMillis: number;
  numberPriceMillis: number;
  aiCreditsMonthly: number;
  limits: PlanLimits;
  public: boolean;
  active: boolean;
  sortOrder: number;
}

export type Usage = Record<'numbers' | 'users' | 'contacts' | 'lists' | 'templates', number>;

/**
 * Planos, assinatura, carteira e créditos de IA (D-18, D-19). Até o gateway (F6) as recargas e
 * assinaturas são lançadas pela equipe da plataforma, sempre com nota e auditoria.
 */
@Injectable()
export class BillingService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
  ) {}

  // --- Planos (catálogo) ---

  listPlans(onlyPublic: boolean) {
    const q = this.handle.db.select().from(plans);
    return (onlyPublic ? q.where(and(eq(plans.public, true), eq(plans.active, true))) : q).orderBy(
      asc(plans.sortOrder),
      asc(plans.priceMillis),
    );
  }

  async createPlan(input: PlanInput, ctx: RequestContext) {
    return this.handle.db.transaction(async (tx) => {
      const [plan] = await tx
        .insert(plans)
        .values(input)
        .onConflictDoNothing({ target: plans.code })
        .returning();
      if (!plan)
        throw new AppError(
          HttpStatus.CONFLICT,
          'plan_code_taken',
          'Já existe um plano com este código',
        );
      await this.audit.record(
        ctx,
        { action: 'plan.create', entityType: 'plan', entityId: plan.id, after: plan },
        tx,
      );
      return plan;
    });
  }

  async updatePlan(id: string, patch: Partial<PlanInput>, ctx: RequestContext) {
    return this.handle.db.transaction(async (tx) => {
      const [before] = await tx.select().from(plans).where(eq(plans.id, id)).for('update');
      if (!before) throw new NotFoundException('Plano não encontrado');
      if (patch.code && patch.code !== before.code) {
        const [dup] = await tx
          .select({ id: plans.id })
          .from(plans)
          .where(and(eq(plans.code, patch.code), ne(plans.id, id)));
        if (dup)
          throw new AppError(
            HttpStatus.CONFLICT,
            'plan_code_taken',
            'Já existe um plano com este código',
          );
      }
      const [after] = await tx
        .update(plans)
        .set({ ...patch, updatedAt: new Date() })
        .where(eq(plans.id, id))
        .returning();
      await this.audit.record(
        ctx,
        { action: 'plan.update', entityType: 'plan', entityId: id, before, after },
        tx,
      );
      return after;
    });
  }

  // --- Assinatura ---

  async setSubscription(
    tenantId: string,
    input: {
      planId: string | null;
      status: 'trial' | 'active' | 'past_due' | 'cancelled';
      currentPeriodEnd?: Date | null;
    },
    ctx: RequestContext,
  ) {
    await this.requireTenant(tenantId);
    if (input.planId) {
      const [p] = await this.handle.db
        .select({ id: plans.id })
        .from(plans)
        .where(eq(plans.id, input.planId));
      if (!p) throw new NotFoundException('Plano não encontrado');
    }
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [before] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, tenantId));
      const values = {
        planId: input.planId,
        status: input.status,
        currentPeriodEnd: input.currentPeriodEnd ?? null,
        updatedAt: new Date(),
      };
      const [after] = await tx
        .insert(subscriptions)
        .values({ tenantId, ...values })
        .onConflictDoUpdate({ target: subscriptions.tenantId, set: values })
        .returning();
      await this.audit.record(
        ctx,
        {
          action: 'subscription.set',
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

  // --- Carteira e créditos ---

  async balance(tx: Tx, tenantId: string): Promise<number> {
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${walletLedger.amountMillis}), 0)` })
      .from(walletLedger)
      .where(eq(walletLedger.tenantId, tenantId));
    return Number(row?.total ?? 0);
  }

  async aiCredits(tx: Tx, tenantId: string): Promise<number> {
    const [row] = await tx
      .select({ total: sql<string>`coalesce(sum(${aiCreditLedger.amount}), 0)` })
      .from(aiCreditLedger)
      .where(eq(aiCreditLedger.tenantId, tenantId));
    return Number(row?.total ?? 0);
  }

  async adjustWallet(
    tenantId: string,
    input: { amountMillis: number; note: string; kind: 'topup' | 'adjust' },
    ctx: RequestContext,
  ) {
    await this.requireTenant(tenantId);
    if (input.kind === 'topup' && input.amountMillis <= 0) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'invalid_amount',
        'Recarga precisa ser um valor positivo',
      );
    }
    return withTenant(this.handle.db, tenantId, async (tx) => {
      // trava por empresa: dois ajustes ao mesmo tempo não leem o mesmo saldo
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`wallet:${tenantId}`}))`);
      const current = await this.balance(tx, tenantId);
      if (current + input.amountMillis < 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'insufficient_balance',
          'O ajuste deixaria o saldo negativo',
        );
      }
      const [entry] = await tx
        .insert(walletLedger)
        .values({
          tenantId,
          kind: input.kind,
          amountMillis: input.amountMillis,
          note: input.note,
          createdBy: ctx.userId,
        })
        .returning();
      await this.audit.record(
        ctx,
        {
          action: `wallet.${input.kind}`,
          entityType: 'tenant',
          entityId: tenantId,
          tenantId,
          after: entry,
        },
        tx,
      );
      return { entry, balanceMillis: current + input.amountMillis };
    });
  }

  async adjustAiCredits(
    tenantId: string,
    input: { amount: number; note: string },
    ctx: RequestContext,
  ) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`ai:${tenantId}`}))`);
      const current = await this.aiCredits(tx, tenantId);
      if (current + input.amount < 0) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'insufficient_credits',
          'O ajuste deixaria os créditos negativos',
        );
      }
      const [entry] = await tx
        .insert(aiCreditLedger)
        .values({
          tenantId,
          kind: input.amount > 0 ? 'grant' : 'adjust',
          amount: input.amount,
          note: input.note,
          createdBy: ctx.userId,
        })
        .returning();
      await this.audit.record(
        ctx,
        {
          action: 'ai_credits.adjust',
          entityType: 'tenant',
          entityId: tenantId,
          tenantId,
          after: entry,
        },
        tx,
      );
      return { entry, credits: current + input.amount };
    });
  }

  async ledger(tenantId: string, before?: Date, limit = 50) {
    return withTenant(this.handle.db, tenantId, (tx) =>
      tx
        .select()
        .from(walletLedger)
        .where(
          and(
            eq(walletLedger.tenantId, tenantId),
            before ? lt(walletLedger.createdAt, before) : undefined,
          ),
        )
        .orderBy(desc(walletLedger.createdAt))
        .limit(limit),
    );
  }

  // --- Visão do cliente e limites ---

  async summary(tenantId: string) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [sub] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.tenantId, tenantId));
      const [plan] = sub?.planId
        ? await tx.select().from(plans).where(eq(plans.id, sub.planId))
        : [];
      return {
        plan: plan ?? null,
        subscription: sub ?? null,
        walletBalanceMillis: await this.balance(tx, tenantId),
        aiCredits: await this.aiCredits(tx, tenantId),
        usage: await this.usage(tx, tenantId),
      };
    });
  }

  async usage(tx: Tx, tenantId: string): Promise<Usage> {
    const count = async (
      table:
        | typeof phoneNumbers
        | typeof tenantMembers
        | typeof contacts
        | typeof contactLists
        | typeof messageTemplates,
    ) => {
      const [r] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(table)
        .where(eq(table.tenantId, tenantId));
      return r?.n ?? 0;
    };
    return {
      numbers: await count(phoneNumbers),
      users: await count(tenantMembers),
      contacts: await count(contacts),
      lists: await count(contactLists),
      templates: await count(messageTemplates),
    };
  }

  /**
   * Lança 409 plan_limit se adicionar `adding` itens passar do limite do plano. Sem plano, ou
   * sem limite para a chave, não limita. Use dentro da transação que cria o item (contexto do tenant).
   */
  async assertWithinLimit(
    tx: Tx,
    tenantId: string,
    key: PlanLimitKey,
    current: number,
    adding = 1,
  ) {
    await setTenantContext(tx, tenantId);
    const [row] = await tx
      .select({ limits: plans.limits })
      .from(subscriptions)
      .innerJoin(plans, eq(plans.id, subscriptions.planId))
      .where(eq(subscriptions.tenantId, tenantId));
    const limit = (row?.limits as PlanLimits | undefined)?.[key];
    if (limit === undefined || limit === null) return;
    if (current + adding > limit) {
      throw new AppError(
        HttpStatus.CONFLICT,
        'plan_limit',
        `Seu plano permite até ${limit} (${PLAN_LIMIT_LABELS[key].toLowerCase()}). Mude de plano para ter mais.`,
        { key, limit, current },
      );
    }
  }

  private async requireTenant(tenantId: string) {
    const [t] = await this.handle.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!t) throw new NotFoundException('Empresa não encontrada');
  }
}
