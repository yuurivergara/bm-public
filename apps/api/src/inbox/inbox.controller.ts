import { can, canMember, type Permission } from '@bm/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../auth/decorators';
import { templateParams, variable } from '../campaigns/campaigns.controller';
import { AppError, ZodPipe } from '../common/http';
import { type AuthInfo, Ctx, CurrentUser, type RequestContext } from '../common/request-context';
import { InboxService, mediaKind, SEND_MEDIA, type SendInput } from './inbox.service';
import { InboxEvents } from './inbox-events.service';
import { QuickRepliesService } from './quick-replies.service';

const listSchema = z
  .object({
    filter: z.enum(['mine', 'unassigned', 'all', 'closed']).default('all'),
    phoneNumberId: z.string().uuid().optional(),
    q: z.string().trim().max(100).optional(),
    before: z.string().max(200).optional(),
  })
  .strict();
const beforeSchema = z.object({ before: z.string().max(200).optional() }).strict();
const sendSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('text'),
      text: z.string().trim().min(1).max(4096),
      replyTo: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('template'),
      templateId: z.string().uuid(),
      variables: z.record(z.string().regex(/^[A-Za-z0-9_]{1,64}$/), variable).default({}),
      templateParams: templateParams.optional(),
    })
    .strict(),
]);
const assignSchema = z.object({ userId: z.string().uuid().nullable() }).strict();
const noteSchema = z.object({ text: z.string().trim().min(1).max(4096) }).strict();
const quickSchema = z
  .object({
    shortcut: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9-]{1,30}$/, 'Use letras minúsculas, números e hífen (até 30)'),
    body: z.string().trim().min(1).max(4096),
  })
  .strict();

const MAX_UPLOAD = Math.max(...Object.values(SEND_MEDIA).map((m) => m.max));

/** Tipos de mídia recebida que o navegador pode abrir; o resto sai como anexo. */
const INLINE_MEDIA = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'audio/aac',
  'audio/amr',
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'video/mp4',
  'video/3gpp',
]);
/** Arquivo de terceiro nunca roda script nem carrega nada no domínio do painel. */
const MEDIA_CSP = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'";

function contentDisposition(inline: boolean, filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_').slice(0, 150) || 'arquivo';
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

const tooLarge = (max: number) =>
  new AppError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'media_too_large',
    `Arquivo grande demais (máximo ${max / (1024 * 1024)} MB para este tipo)`,
  );

@Controller('tenants/:tenantId/inbox')
export class InboxController {
  constructor(
    private readonly inbox: InboxService,
    private readonly quick: QuickRepliesService,
    private readonly events: InboxEvents,
  ) {}

  private can(auth: AuthInfo, tenantId: string, p: Permission) {
    if (auth.kind === 'platform') return can(auth.role, p);
    const m = auth.memberships.find((x) => x.tenantId === tenantId);
    return !!m && canMember(m.role, p);
  }

  @Get('conversations')
  @RequirePermission('inbox.read')
  list(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>,
    @CurrentUser() auth: AuthInfo,
  ) {
    return this.inbox.list(tenantId, auth.userId, q);
  }

  @Get('summary')
  @RequirePermission('inbox.read')
  summary(@Param('tenantId', ParseUUIDPipe) tenantId: string, @CurrentUser() auth: AuthInfo) {
    return this.inbox.summary(tenantId, auth.userId);
  }

  @Get('conversations/:conversationId')
  @RequirePermission('inbox.read')
  get(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
  ) {
    return this.inbox.get(tenantId, id);
  }

  @Get('conversations/:conversationId/messages')
  @RequirePermission('inbox.read')
  messages(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Query(new ZodPipe(beforeSchema)) q: z.infer<typeof beforeSchema>,
  ) {
    return this.inbox.messages(tenantId, id, q.before);
  }

  /** JSON (texto ou modelo) ou multipart (`file` + `caption`) para mídia. */
  @Post('conversations/:conversationId/messages')
  @RequirePermission('inbox.reply')
  async send(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Req() req: FastifyRequest,
    @Ctx() ctx: RequestContext,
  ) {
    let input: SendInput;
    if (req.isMultipart()) {
      let file: { data: Buffer; mime: string; filename: string } | undefined;
      let caption: string | undefined;
      for await (const part of req.parts({ limits: { fileSize: MAX_UPLOAD + 1 } })) {
        if (part.type === 'file') {
          // confere o tipo antes de ler e lê só até o limite do tipo (não 100 MB para uma imagem)
          const kind = mediaKind(part.mimetype);
          if (!kind) {
            part.file.resume();
            throw new AppError(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'media_type_not_allowed',
              'Tipo de arquivo não aceito pelo WhatsApp',
            );
          }
          const max = SEND_MEDIA[kind].max;
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of part.file as AsyncIterable<Buffer>) {
            size += chunk.length;
            if (size > max) throw tooLarge(max);
            chunks.push(chunk);
          }
          if (part.file.truncated) throw tooLarge(max);
          file = {
            data: Buffer.concat(chunks, size),
            mime: part.mimetype,
            filename: part.filename || 'arquivo',
          };
        } else if (part.fieldname === 'caption') {
          caption = String(part.value).slice(0, 1024);
        }
      }
      if (!file?.data.length) {
        throw new AppError(HttpStatus.BAD_REQUEST, 'file_required', 'Escolha um arquivo');
      }
      input = { type: 'media', ...file, caption };
    } else {
      input = sendSchema.parse(req.body);
    }
    return this.inbox.send(tenantId, id, input, ctx);
  }

  @Post('conversations/:conversationId/read')
  @HttpCode(200)
  @RequirePermission('inbox.read')
  read(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
  ) {
    return this.inbox.markRead(tenantId, id);
  }

  @Put('conversations/:conversationId/assignee')
  @RequirePermission('inbox.reply')
  assign(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(assignSchema)) body: z.infer<typeof assignSchema>,
    @CurrentUser() auth: AuthInfo,
    @Ctx() ctx: RequestContext,
  ) {
    return this.inbox.assign(
      tenantId,
      id,
      body.userId,
      { userId: auth.userId, canManage: this.can(auth, tenantId, 'inbox.manage') },
      ctx,
    );
  }

  @Post('conversations/:conversationId/close')
  @HttpCode(200)
  @RequirePermission('inbox.reply')
  close(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.inbox.setStatus(tenantId, id, 'closed', ctx);
  }

  @Post('conversations/:conversationId/reopen')
  @HttpCode(200)
  @RequirePermission('inbox.reply')
  reopen(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.inbox.setStatus(tenantId, id, 'open', ctx);
  }

  @Post('conversations/:conversationId/notes')
  @RequirePermission('inbox.reply')
  note(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('conversationId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(noteSchema)) body: z.infer<typeof noteSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.inbox.addNote(tenantId, id, body.text, ctx);
  }

  @Get('quick-replies')
  @RequirePermission('inbox.read')
  quickList(@Param('tenantId', ParseUUIDPipe) tenantId: string) {
    return this.quick.list(tenantId);
  }

  @Post('quick-replies')
  @RequirePermission('inbox.manage')
  quickCreate(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Body(new ZodPipe(quickSchema)) body: z.infer<typeof quickSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.quick.create(tenantId, body, ctx);
  }

  @Put('quick-replies/:quickReplyId')
  @RequirePermission('inbox.manage')
  quickUpdate(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('quickReplyId', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(quickSchema)) body: z.infer<typeof quickSchema>,
    @Ctx() ctx: RequestContext,
  ) {
    return this.quick.update(tenantId, id, body, ctx);
  }

  @Delete('quick-replies/:quickReplyId')
  @RequirePermission('inbox.manage')
  quickDelete(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('quickReplyId', ParseUUIDPipe) id: string,
    @Ctx() ctx: RequestContext,
  ) {
    return this.quick.remove(tenantId, id, ctx);
  }

  /** Tempo real (SSE): `event: conversation` quando uma conversa da empresa muda. */
  @Get('stream')
  @RequirePermission('inbox.read')
  stream(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    res.hijack();
    const raw = res.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    raw.write(': conectado\n\n');
    const off = this.events.subscribe(tenantId, (e) => {
      raw.write(`event: conversation\ndata: ${JSON.stringify(e)}\n\n`);
    });
    const ping = setInterval(() => raw.write(': ping\n\n'), 25_000);
    let untrack = () => {};
    const end = () => {
      clearInterval(ping);
      off();
      untrack();
    };
    // no desligamento encerra o stream (o painel reconecta em outro processo)
    untrack = this.events.track(() => {
      end();
      raw.end();
    });
    req.raw.on('close', end);
    raw.on('error', end);
  }

  @Get('media/:mediaId')
  @RequirePermission('inbox.read')
  async media(
    @Param('tenantId', ParseUUIDPipe) tenantId: string,
    @Param('mediaId', ParseUUIDPipe) mediaId: string,
    @Res() res: FastifyReply,
  ) {
    const f = await this.inbox.mediaFile(tenantId, mediaId);
    // o tipo vem de quem mandou: só imagem/áudio/vídeo abrem no navegador; o resto baixa
    const mime = f.mime.split(';')[0]?.trim().toLowerCase() ?? '';
    const inline = INLINE_MEDIA.has(mime);
    return res
      .header('content-type', inline ? mime : 'application/octet-stream')
      .header('content-disposition', contentDisposition(inline, f.filename))
      .header('content-security-policy', MEDIA_CSP)
      .header('cache-control', 'private, max-age=86400')
      .header('x-content-type-options', 'nosniff')
      .send(f.stream);
  }
}
