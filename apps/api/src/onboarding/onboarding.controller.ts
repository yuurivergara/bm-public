import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { RouteConfig } from '@nestjs/platform-fastify';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { Public, RequirePermission } from '../auth/decorators';
import { ZodPipe } from '../common/http';
import { Ctx, type RequestContext } from '../common/request-context';
import { OnboardingService } from './onboarding.service';

const metaId = z
  .string()
  .trim()
  .regex(/^\d{5,25}$/, 'ID da Meta inválido');

const completeSchema = z
  .object({
    code: z.string().trim().min(10).max(2048),
    businessId: metaId.optional(),
    wabaId: metaId.optional(),
    phoneNumberId: metaId.optional(),
  })
  .strict();

const eventSchema = z
  .object({
    event: z.enum(['CANCEL', 'ERROR']),
    currentStep: z.string().trim().max(100).optional(),
    errorCode: z.number().int().optional(),
    errorMessage: z.string().max(1000).optional(),
    sessionId: z.string().trim().max(200).optional(),
  })
  .strict();

/** Origem pública do painel a partir da requisição (o link aponta para a página /connect). */
function originOf(req: FastifyRequest): string {
  const proto = String(req.headers['x-forwarded-proto'] ?? req.protocol)
    .split(',')[0]
    ?.trim();
  return `${proto || 'https'}://${req.headers['x-forwarded-host'] ?? req.headers.host}`;
}

/** Links de conexão (operador) — docs/04-endpoints.md §1.3. */
@Controller('tenants/:tenantId/onboarding-links')
export class OnboardingLinksController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @RequirePermission('assets.read')
  list(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.onboarding.listLinks(tenantId);
  }

  @Post()
  @RequirePermission('assets.write')
  create(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Req() req: FastifyRequest,
    @Ctx() ctx: RequestContext,
  ) {
    return this.onboarding.createLink(tenantId, originOf(req), ctx);
  }

  @Post(':linkId/revoke')
  @HttpCode(200)
  @RequirePermission('assets.write')
  revoke(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('linkId', ParseUUIDPipe) linkId: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.onboarding.revokeLink(tenantId, linkId, ctx);
  }
}

/** Limite por IP nas rotas públicas do link (o token já é imprevisível; isto só freia abuso). */
const PUBLIC_RATE_LIMIT = { rateLimit: { max: 30, timeWindow: '1 minute' } };

/** Página pública do Embedded Signup (/connect/:token) — única rota pública do produto. */
@Public()
@Controller('connect/:token')
export class ConnectController {
  constructor(private readonly onboarding: OnboardingService) {}

  @Get()
  @RouteConfig(PUBLIC_RATE_LIMIT)
  info(@Param('token') token: string) {
    return this.onboarding.publicInfo(token);
  }

  @Post('complete')
  @HttpCode(200)
  @RouteConfig(PUBLIC_RATE_LIMIT)
  complete(
    @Param('token') token: string,
    @Body(new ZodPipe(completeSchema)) body: z.infer<typeof completeSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.onboarding.complete(token, body, ctx);
  }

  @Post('events')
  @HttpCode(200)
  @RouteConfig(PUBLIC_RATE_LIMIT)
  event(
    @Param('token') token: string,
    @Body(new ZodPipe(eventSchema)) body: z.infer<typeof eventSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.onboarding.recordEvent(token, body, ctx);
  }
}
