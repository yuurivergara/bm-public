import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
} from '@nestjs/common';
import { z } from 'zod';
import { RequirePermission } from '../auth/decorators';
import { ZodPipe } from '../common/http';
import { Ctx, type RequestContext } from '../common/request-context';
import { PROJECT_ITEM_KINDS, ProjectsService } from './projects.service';

const projectSchema = z.object({
  name: z.string().trim().min(1).max(80),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Cor no formato #RRGGBB')
    .optional(),
});
const itemsSchema = z.object({
  kind: z.enum(PROJECT_ITEM_KINDS),
  ids: z.array(z.string().uuid()).min(1).max(500),
});

@Controller('tenants/:tenantId/projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get()
  @RequirePermission('tenants.read')
  list(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.projects.list(tenantId);
  }

  @Post()
  @RequirePermission('projects.write')
  create(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodPipe(projectSchema)) body: z.infer<typeof projectSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.projects.create(tenantId, body, ctx);
  }

  @Patch(':projectId')
  @RequirePermission('projects.write')
  update(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodPipe(projectSchema.partial())) body: Partial<z.infer<typeof projectSchema>>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.projects.update(tenantId, projectId, body, ctx);
  }

  @Delete(':projectId')
  @HttpCode(204)
  @RequirePermission('projects.write')
  async remove(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Ctx() ctx: RequestContext,
  ) {
    await this.projects.remove(tenantId, projectId, ctx);
  }

  @Put(':projectId/items')
  @RequirePermission('projects.write')
  assign(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body(new ZodPipe(itemsSchema)) body: z.infer<typeof itemsSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.projects.assign(tenantId, projectId, body.kind, body.ids, ctx);
  }

  @Post('unassign')
  @HttpCode(200)
  @RequirePermission('projects.write')
  unassign(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodPipe(itemsSchema)) body: z.infer<typeof itemsSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.projects.assign(tenantId, null, body.kind, body.ids, ctx);
  }
}
