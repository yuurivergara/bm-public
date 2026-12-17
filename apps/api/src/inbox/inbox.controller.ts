import { Controller, Get, Param, ParseUUIDPipe, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { RequirePermission } from '../auth/decorators';
import { InboxService } from './inbox.service';

@Controller('tenants/:tenantId/inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get('media/:mediaId')
  @RequirePermission('inbox.read')
  async media(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
    @Res() res: FastifyReply,
  ) {
    const f = await this.inbox.mediaFile(tenantId, mediaId);
    return res
      .header('content-type', f.mime)
      .header('content-disposition', `inline; filename="${f.filename}"`)
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .send(f.stream);
  }
}
