import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../auth/decorators';
import { ZodPipe } from '../common/http';
import { Ctx, type RequestContext } from '../common/request-context';
import { NumbersService } from './numbers.service';

const providerSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    apiKind: z.enum(['manual', 'sms_webhook', 'voice_transcription', 'twilio']).default('manual'),
  })
  .strict();

const inventorySchema = z
  .object({
    providerId: z.string().uuid(),
    phone: z.string().trim().min(8).max(20),
    monthlyCostBrl: z.number().min(0).max(100_000),
    notes: z.string().trim().max(500).nullish(),
  })
  .strict();

const inventoryQuery = z.object({
  status: z.enum(['available', 'verifying', 'active', 'quarantine', 'cancelled']).optional(),
});

const availableQuery = z.object({
  areaCode: z
    .string()
    .regex(/^[1-9][0-9]$/, 'DDD com 2 dígitos')
    .optional(),
});

const purchaseSchema = z
  .object({
    phone: z.string().trim().min(8).max(20),
    monthlyCostBrl: z.number().min(0).max(100_000),
    notes: z.string().trim().max(500).nullish(),
  })
  .strict();

const cancelSchema = z.object({ reason: z.string().trim().min(3).max(300) }).strict();

const assignSchema = z
  .object({
    wabaId: z.string().uuid(),
    inventoryId: z.string().uuid().optional(),
    verifiedName: z.string().trim().min(3).max(120),
  })
  .strict();

const requestCodeSchema = z
  .object({
    method: z.enum(['SMS', 'VOICE']).default('SMS'),
    language: z
      .string()
      .regex(/^[a-z]{2}(_[A-Z]{2})?$/)
      .default('pt_BR'),
  })
  .strict();

const verifySchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, 'Código de 6 dígitos'),
  })
  .strict();

const releaseSchema = z
  .object({
    reason: z.string().trim().min(3).max(300),
    /** obrigatório quando o cliente tem mais de um número (D-24) */
    assignmentId: z.string().uuid().optional(),
  })
  .strict();

const buySchema = z
  .object({
    wabaId: z.string().uuid(),
    verifiedName: z.string().trim().min(3).max(120),
  })
  .strict();

/** Estoque de números (docs/04-endpoints.md §1.6). */
@Controller()
export class NumbersController {
  constructor(private readonly numbers: NumbersService) {}

  @Get('number-providers')
  @RequirePermission('numbers.manage')
  async providers() {
    return { data: await this.numbers.listProviders() };
  }

  @Post('number-providers')
  @RequirePermission('numbers.manage')
  createProvider(
    @Body(new ZodPipe(providerSchema)) body: z.infer<typeof providerSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.createProvider(body, ctx);
  }

  /** Números à venda na Twilio (fornecedor 'twilio'). */
  @Get('number-providers/:providerId/available')
  @RequirePermission('numbers.manage')
  async available(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Query(new ZodPipe(availableQuery)) q: z.infer<typeof availableQuery>,
  ) {
    return { data: await this.numbers.searchAvailable(providerId, q.areaCode) };
  }

  /** Compra na Twilio e põe no estoque (gasta saldo da conta Twilio). */
  @Post('number-providers/:providerId/purchase')
  @RequirePermission('numbers.manage')
  purchase(
    @Param('providerId', ParseUUIDPipe) providerId: string,
    @Body(new ZodPipe(purchaseSchema)) body: z.infer<typeof purchaseSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.purchase(providerId, body, ctx);
  }

  /** Tira do estoque; se for da Twilio, cancela a linha lá (irreversível). */
  @Post('number-inventory/:inventoryId/cancel')
  @HttpCode(200)
  @RequirePermission('numbers.manage')
  cancel(
    @Param('inventoryId', ParseUUIDPipe) inventoryId: string,
    @Body(new ZodPipe(cancelSchema)) body: z.infer<typeof cancelSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.cancelInventory(inventoryId, body.reason, ctx);
  }

  @Get('number-inventory')
  @RequirePermission('numbers.read')
  async inventory(@Query(new ZodPipe(inventoryQuery)) q: z.infer<typeof inventoryQuery>) {
    return { data: await this.numbers.listInventory(q.status) };
  }

  @Post('number-inventory')
  @RequirePermission('numbers.manage')
  addInventory(
    @Body(new ZodPipe(inventorySchema)) body: z.infer<typeof inventorySchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.addInventory(body, ctx);
  }

  @Get('tenants/:tenantId/number')
  @RequirePermission('numbers.read')
  tenantNumber(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.numbers.tenantNumber(tenantId);
  }

  /** Atribui e adiciona à WABA (passo 1). Idempotente: repetir retoma após falha. */
  @Post('tenants/:tenantId/number/assign')
  @HttpCode(200)
  @RequirePermission('numbers.assign')
  assign(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodPipe(assignSchema)) body: z.infer<typeof assignSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.assign(tenantId, body, ctx);
  }

  /** Compra pelo próprio cliente (D-25): próximo número do estoque, 1ª mensalidade da carteira. */
  @Post('tenants/:tenantId/number/buy')
  @HttpCode(200)
  @RequirePermission('numbers.register')
  buy(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodPipe(buySchema)) body: z.infer<typeof buySchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.buy(tenantId, body, ctx);
  }

  @Post('tenants/:tenantId/phone-numbers/:phoneId/verification/request')
  @HttpCode(200)
  @RequirePermission('numbers.register')
  requestCode(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('phoneId', ParseUUIDPipe) phoneId: string,
    @Body(new ZodPipe(requestCodeSchema)) body: z.infer<typeof requestCodeSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.requestCode(tenantId, phoneId, body, ctx);
  }

  @Post('tenants/:tenantId/phone-numbers/:phoneId/verification/verify')
  @HttpCode(200)
  @RequirePermission('numbers.register')
  verify(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('phoneId', ParseUUIDPipe) phoneId: string,
    @Body(new ZodPipe(verifySchema)) body: z.infer<typeof verifySchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.verifyCode(tenantId, phoneId, body.code, ctx);
  }

  @Post('tenants/:tenantId/phone-numbers/:phoneId/register')
  @HttpCode(200)
  @RequirePermission('numbers.register')
  register(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('phoneId', ParseUUIDPipe) phoneId: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.register(tenantId, phoneId, ctx);
  }

  /** Somente em offboarding: libera para quarentena (FR-NUM-05). */
  @Post('tenants/:tenantId/number/release')
  @HttpCode(200)
  @RequirePermission('numbers.manage')
  release(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodPipe(releaseSchema)) body: z.infer<typeof releaseSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.numbers.release(tenantId, body.reason, ctx, body.assignmentId);
  }
}
