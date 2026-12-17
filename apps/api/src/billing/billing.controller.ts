import { PLAN_LIMIT_KEYS } from '@bm/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { Public, RequirePermission } from '../auth/decorators';
import { ZodPipe } from '../common/http';
import { Ctx, type RequestContext } from '../common/request-context';
import { BillingService } from './billing.service';

const millis = z.number().int().min(0).max(1_000_000_000_000);
const limitsSchema = z
  .object(
    Object.fromEntries(
      PLAN_LIMIT_KEYS.map((k) => [k, z.number().int().min(0).max(100_000_000).optional()]),
    ),
  )
  .strict();

const planSchema = z.object({
  code: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]{2,40}$/, 'Use letras minúsculas, números e hífen'),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(500).nullish(),
  priceMillis: millis,
  messagePriceMillis: millis,
  /** D-25: mensalidade de cada número comprado conosco */
  numberPriceMillis: millis.default(0),
  aiCreditsMonthly: z.number().int().min(0).max(100_000_000),
  limits: limitsSchema.default({}),
  public: z.boolean().default(true),
  active: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});

const subscriptionSchema = z.object({
  planId: z.string().uuid().nullable(),
  status: z.enum(['trial', 'active', 'past_due', 'cancelled']),
  currentPeriodEnd: z.coerce.date().nullish(),
});
const walletSchema = z.object({
  amountMillis: z
    .number()
    .int()
    .refine((v) => v !== 0, 'Informe um valor')
    .refine((v) => Math.abs(v) <= 1_000_000_000_000),
  note: z.string().trim().min(3).max(300),
  kind: z.enum(['topup', 'adjust']).default('adjust'),
});
const creditsSchema = z.object({
  amount: z
    .number()
    .int()
    .refine((v) => v !== 0, 'Informe um valor'),
  note: z.string().trim().min(3).max(300),
});
const cursorSchema = z.object({ before: z.coerce.date().optional() });

/** Planos visíveis na landing page. */
@Controller('public/plans')
export class PublicPlansController {
  constructor(private readonly billing: BillingService) {}

  @Public()
  @Get()
  async list() {
    const rows = await this.billing.listPlans(true);
    return {
      data: rows.map(
        ({
          id,
          code,
          name,
          description,
          priceMillis,
          messagePriceMillis,
          numberPriceMillis,
          aiCreditsMonthly,
          limits,
        }) => ({
          id,
          code,
          name,
          description,
          priceMillis,
          messagePriceMillis,
          numberPriceMillis,
          aiCreditsMonthly,
          limits,
        }),
      ),
    };
  }
}

/** Planos, assinatura e ajustes de saldo (equipe da plataforma). */
@Controller('platform')
export class PlatformBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('plans')
  @RequirePermission('platform.billing')
  async plans() {
    return { data: await this.billing.listPlans(false) };
  }

  @Post('plans')
  @RequirePermission('platform.billing')
  createPlan(
    @Body(new ZodPipe(planSchema)) body: z.infer<typeof planSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.billing.createPlan(body, ctx);
  }

  @Patch('plans/:id')
  @RequirePermission('platform.billing')
  updatePlan(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(planSchema.partial())) body: Partial<z.infer<typeof planSchema>>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.billing.updatePlan(id, body, ctx);
  }

  @Put('companies/:id/subscription')
  @RequirePermission('platform.billing')
  subscription(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(subscriptionSchema)) body: z.infer<typeof subscriptionSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.billing.setSubscription(id, body, ctx);
  }

  @Post('companies/:id/wallet')
  @HttpCode(200)
  @RequirePermission('platform.billing')
  wallet(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(walletSchema)) body: z.infer<typeof walletSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.billing.adjustWallet(id, body, ctx);
  }

  @Post('companies/:id/ai-credits')
  @HttpCode(200)
  @RequirePermission('platform.billing')
  credits(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(creditsSchema)) body: z.infer<typeof creditsSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.billing.adjustAiCredits(id, body, ctx);
  }
}

/** Plano, saldo e extrato da própria empresa. */
@Controller('tenants/:tenantId')
export class TenantBillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('billing')
  @RequirePermission('billing.read')
  summary(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.billing.summary(tenantId);
  }

  @Get('wallet/ledger')
  @RequirePermission('billing.read')
  async ledger(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query(new ZodPipe(cursorSchema)) q: z.infer<typeof cursorSchema>,
  ) {
    return { data: await this.billing.ledger(tenantId, q.before) };
  }
}
