import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../auth/decorators';
import { ZodPipe } from '../common/http';
import { Ctx, type RequestContext } from '../common/request-context';
import { CampaignsService } from './campaigns.service';

const variable = z
  .object({
    source: z.enum(['name', 'attribute', 'fixed']),
    value: z.string().trim().max(1024).optional(),
    fallback: z.string().trim().max(1024).optional(),
  })
  .strict();

const hour = z.number().int().min(0).max(23);
const createSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    listId: z.string().uuid(),
    templateId: z.string().uuid(),
    phoneNumberId: z.string().uuid().optional(),
    phoneNumbers: z
      .array(
        z
          .object({
            phoneNumberId: z.string().uuid(),
            cap: z.number().int().min(1).max(10_000_000).nullish(),
          })
          .strict(),
      )
      .min(1)
      .max(20)
      .optional(),
    variables: z.record(z.string().regex(/^[A-Za-z0-9_]{1,64}$/), variable).default({}),
    templateBId: z.string().uuid().nullish(),
    abSplit: z.number().int().min(1).max(99).nullish(),
    scheduledAt: z.coerce.date().nullish(),
    batchSize: z.number().int().min(1).max(1_000_000).nullish(),
    batchIntervalMinutes: z.number().int().min(1).max(10_080).nullish(),
    dailyCap: z.number().int().min(1).max(10_000_000).nullish(),
    windowStartHour: hour.nullish(),
    windowEndHour: z.number().int().min(1).max(24).nullish(),
  })
  .strict()
  .refine((v) => v.phoneNumberId || v.phoneNumbers?.length, {
    message: 'Escolha ao menos um número',
    path: ['phoneNumbers'],
  })
  .refine((v) => !v.batchSize === !v.batchIntervalMinutes, {
    message: 'Informe o tamanho do lote e o intervalo juntos',
    path: ['batchIntervalMinutes'],
  })
  .refine(
    (v) =>
      (v.windowStartHour == null) === (v.windowEndHour == null) &&
      (v.windowStartHour == null || v.windowStartHour !== (v.windowEndHour as number) % 24),
    { message: 'Informe início e fim da janela (diferentes)', path: ['windowEndHour'] },
  )
  .refine((v) => !v.scheduledAt || v.scheduledAt.getTime() > Date.now() - 60_000, {
    message: 'O horário agendado já passou',
    path: ['scheduledAt'],
  });

const recipientsQuery = z
  .object({
    status: z
      .enum([
        'pending',
        'sending',
        'accepted',
        'sent',
        'delivered',
        'read',
        'failed',
        'skipped',
        'uncertain',
        'cancelled',
      ])
      .optional(),
    after: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  })
  .strict();

/** Campanhas (S5, docs/04-endpoints.md §1.9) — sempre no contexto de um cliente. */
@Controller('tenants/:tenantId')
export class CampaignsController {
  constructor(private readonly campaigns: CampaignsService) {}

  @Get('campaigns')
  @RequirePermission('campaigns.read')
  list(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('projectId', new ParseUUIDPipe({ optional: true })) projectId?: string,
  ) {
    return this.campaigns.list(tenantId, projectId);
  }

  @Post('campaigns')
  @RequirePermission('campaigns.write')
  create(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.campaigns.create(tenantId, body, ctx);
  }

  @Get('campaigns/estimate')
  @RequirePermission('campaigns.read')
  estimate(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query('listId', ParseUUIDPipe) listId: string,
  ) {
    return this.campaigns.estimate(tenantId, listId);
  }

  @Get('campaigns/:campaignId')
  @RequirePermission('campaigns.read')
  get(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
  ) {
    return this.campaigns.get(tenantId, campaignId);
  }

  @Get('campaigns/:campaignId/preview')
  @RequirePermission('campaigns.read')
  preview(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
  ) {
    return this.campaigns.preview(tenantId, campaignId);
  }

  @Get('campaigns/:campaignId/recipients')
  @RequirePermission('campaigns.read')
  recipients(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Query(new ZodPipe(recipientsQuery)) q: z.infer<typeof recipientsQuery>,
  ) {
    return this.campaigns.recipients(tenantId, campaignId, q);
  }

  @Post('campaigns/:campaignId/start')
  @HttpCode(200)
  @RequirePermission('campaigns.write')
  start(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.campaigns.start(tenantId, campaignId, ctx);
  }

  @Post('campaigns/:campaignId/pause')
  @HttpCode(200)
  @RequirePermission('campaigns.write')
  pause(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.campaigns.pause(tenantId, campaignId, ctx);
  }

  @Post('campaigns/:campaignId/resume')
  @HttpCode(200)
  @RequirePermission('campaigns.write')
  resume(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.campaigns.resume(tenantId, campaignId, ctx);
  }

  @Post('campaigns/:campaignId/cancel')
  @HttpCode(200)
  @RequirePermission('campaigns.write')
  cancel(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.campaigns.cancel(tenantId, campaignId, ctx);
  }

  @Post('campaigns/:campaignId/finish')
  @HttpCode(200)
  @RequirePermission('campaigns.write')
  finish(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.campaigns.finish(tenantId, campaignId, ctx);
  }

  @Post('campaigns/:campaignId/retry-uncertain')
  @HttpCode(200)
  @RequirePermission('campaigns.write')
  retryUncertain(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('campaignId', ParseUUIDPipe) campaignId: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.campaigns.retryUncertain(tenantId, campaignId, ctx);
  }

  @Get('capacity')
  @RequirePermission('campaigns.read')
  capacity(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.campaigns.capacity(tenantId);
  }
}
