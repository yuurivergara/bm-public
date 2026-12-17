import { isValidCnpj, normalizeCnpj } from '@bm/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../auth/decorators';
import { ZodPipe } from '../common/http';
import { Ctx, type RequestContext } from '../common/request-context';
import { ApprovalsService } from './approvals.service';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

const profileSchema = z.object({
  legalName: text(2, 200),
  cnpj: z.string().trim().transform(normalizeCnpj).refine(isValidCnpj, 'CNPJ inválido'),
  website: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v === '' ? null : /^https?:\/\//i.test(v) ? v : `https://${v}`))
    .refine((v) => v === null || /^https?:\/\/[^\s.]+\.[^\s]+$/i.test(v), 'Site inválido')
    .nullish(),
  segment: text(2, 80),
  contactsOrigin: text(10, 1000),
  monthlyVolume: z.enum(['ate-10k', '10k-100k', '100k-1m', 'acima-1m']),
  contactPhone: z.string().trim().max(30).nullish(),
});

const decisionSchema = z.object({ note: z.string().trim().max(1000).optional() });
const rejectSchema = z.object({ note: text(5, 1000) });
const statusSchema = z.enum(['submitted', 'approved', 'rejected', 'draft']).default('submitted');

/** Perfil da empresa (cliente) — D-20. */
@Controller('tenants/:tenantId/profile')
export class CompanyProfileController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @RequirePermission('tenants.read')
  get(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.approvals.profile(tenantId);
  }

  @Put()
  @RequirePermission('company.write')
  submit(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodPipe(profileSchema)) body: z.infer<typeof profileSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.approvals.submit(tenantId, body, ctx);
  }
}

/** Fila de aprovação (equipe da plataforma). */
@Controller('platform/approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @RequirePermission('platform.approvals')
  async list(@Query('status', new ZodPipe(statusSchema)) status: z.infer<typeof statusSchema>) {
    return { data: await this.approvals.list(status) };
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermission('platform.approvals')
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(decisionSchema)) body: z.infer<typeof decisionSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.approvals.decide(id, 'approved', body.note, ctx);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermission('platform.approvals')
  reject(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(rejectSchema)) body: z.infer<typeof rejectSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.approvals.decide(id, 'rejected', body.note, ctx);
  }
}
