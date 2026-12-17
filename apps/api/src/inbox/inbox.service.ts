import { createHash } from 'node:crypto';
import { type CampaignVariable, type DbHandle, orm, type Tx, withTenant } from '@bm/db';
import { classifyMetaError, MetaApiError, type MetaClient } from '@bm/meta-client';
import { decryptSecret, hashPhone, type KeyProvider, normalizePhone } from '@bm/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { lockWallet, messagePrice, walletBalance } from '../campaigns/campaign-billing';
import {
  analyzeTemplate,
  renderBody,
  resolveParams,
  type TemplateParams,
} from '../campaigns/render';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from '../core/audit.service';
import { DB, KEY_PROVIDER, META_CLIENT } from '../core/tokens';
import { refundInboxCharge, sweepStaleSending, UNCERTAIN_TEXT } from './inbox-billing';
import { notifyInbox } from './inbox-ingest';
import { MediaWorker } from './media-worker.service';

const { sql } = orm;

export const CONVERSATIONS_PAGE = 30;
export const MESSAGES_PAGE = 50;
const WINDOW_MS = 24 * 3600 * 1000;
export const WINDOW_CLOSED_TEXT = 'A janela de 24 h fechou: envie um modelo';

/** Tipos e tamanhos aceitos no envio (docs/10 §15). */
const MB = 1024 * 1024;
export const SEND_MEDIA: Record<
  'image' | 'video' | 'audio' | 'document',
  { mimes: string[]; max: number }
> = {
  image: { mimes: ['image/jpeg', 'image/png'], max: 5 * MB },
  video: { mimes: ['video/mp4', 'video/3gpp'], max: 16 * MB },
  audio: {
    mimes: ['audio/aac', 'audio/amr', 'audio/mpeg', 'audio/mp4', 'audio/ogg'],
    max: 16 * MB,
  },
  document: {
    mimes: [
      'application/pdf',
      'text/plain',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ],
    max: 100 * MB,
  },
};

export function mediaKind(mime: string): keyof typeof SEND_MEDIA | null {
  const base = mime.split(';')[0]?.trim().toLowerCase() ?? '';
  for (const [k, v] of Object.entries(SEND_MEDIA)) {
    if (v.mimes.includes(base)) return k as keyof typeof SEND_MEDIA;
  }
  return null;
}

export type ConversationFilter = 'mine' | 'unassigned' | 'all' | 'closed';

export type SendInput =
  | { type: 'text'; text: string; replyTo?: string }
  | {
      type: 'template';
      templateId: string;
      variables: Record<string, CampaignVariable>;
      templateParams?: TemplateParams;
    }
  | { type: 'media'; data: Buffer; mime: string; filename: string; caption?: string };

type ConvRow = {
  id: string;
  cursor_ts: string;
  phone_number_id: string;
  display_phone: string | null;
  verified_name: string | null;
  wa_user_id: string | null;
  wa_phone: string | null;
  profile_name: string | null;
  status: string;
  assigned_user_id: string | null;
  assignee_name: string | null;
  last_inbound_at: Date | null;
  last_message_at: Date;
  last_preview: string | null;
  unread_count: number;
};

type MsgRow = {
  id: string;
  cursor_ts: string;
  direction: string;
  wamid: string | null;
  type: string;
  body: string | null;
  payload: Record<string, unknown>;
  reply_to_wamid: string | null;
  status: string;
  error_code: number | null;
  error_message: string | null;
  sent_by: string | null;
  sent_by_name: string | null;
  created_at: Date;
  media_id: string | null;
  media_status: string | null;
  media_mime: string | null;
  media_filename: string | null;
  media_size: number | null;
};

const windowEnds = (at: Date | null) => (at ? new Date(new Date(at).getTime() + WINDOW_MS) : null);

function conversationView(r: ConvRow) {
  return {
    id: r.id,
    phoneNumber: {
      id: r.phone_number_id,
      displayPhone: r.display_phone,
      verifiedName: r.verified_name,
    },
    waPhone: r.wa_phone,
    waUserId: r.wa_user_id,
    profileName: r.profile_name,
    status: r.status,
    assignee: r.assigned_user_id ? { id: r.assigned_user_id, name: r.assignee_name } : null,
    lastInboundAt: r.last_inbound_at,
    windowEndsAt: windowEnds(r.last_inbound_at),
    lastMessageAt: r.last_message_at,
    lastPreview: r.last_preview,
    unreadCount: r.unread_count,
  };
}

function messageView(r: MsgRow) {
  return {
    id: r.id,
    direction: r.direction,
    wamid: r.wamid,
    type: r.type,
    body: r.body,
    payload: r.payload ?? {},
    replyToWamid: r.reply_to_wamid,
    status: r.status,
    errorCode: r.error_code,
    errorMessage: r.error_message,
    sentBy: r.sent_by ? { id: r.sent_by, name: r.sent_by_name } : null,
    createdAt: r.created_at,
    media: r.media_id
      ? {
          id: r.media_id,
          status: r.media_status,
          mime: r.media_mime,
          filename: r.media_filename,
          size: r.media_size === null ? null : Number(r.media_size),
        }
      : null,
  };
}

/**
 * Cursor de página: instante com precisão total (texto do Postgres) + id, para não pular linhas
 * do mesmo instante. Opaco para o painel.
 */
export function encodeCursor(ts: string, id: string): string {
  return Buffer.from(`${ts}|${id}`).toString('base64url');
}
const CURSOR_TS = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function decodeCursor(cursor: string): { ts: string; id: string } {
  const [ts, id] = Buffer.from(cursor, 'base64url').toString().split('|');
  if (!ts || !id || !CURSOR_TS.test(ts) || !UUID.test(id)) {
    throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_cursor', 'Página inválida');
  }
  return { ts, id };
}

const CONV_SELECT = sql`
  select c.id, c.phone_number_id, p.display_phone_number as display_phone, p.verified_name,
         c.wa_user_id, c.wa_phone, c.profile_name, c.status, c.assigned_user_id, u.name as assignee_name,
         c.last_inbound_at, c.last_message_at, c.last_preview, c.unread_count,
         c.last_message_at::text as cursor_ts
    from conversations c
    join phone_numbers p on p.id = c.phone_number_id
    left join users u on u.id = c.assigned_user_id`;

const MSG_SELECT = sql`
  select m.id, m.direction, m.wamid, m.type, m.body, m.payload, m.reply_to_wamid, m.status,
         m.error_code, m.error_message, m.sent_by, u.name as sent_by_name, m.created_at,
         m.created_at::text as cursor_ts,
         m.media_id, md.status as media_status, md.mime_type as media_mime,
         md.filename as media_filename, md.size_bytes as media_size
    from inbox_messages m
    left join users u on u.id = m.sent_by
    left join inbox_media md on md.id = m.media_id`;

const preview = (s: string) => (s.length > 120 ? `${s.slice(0, 119)}…` : s);

/** Caixa de entrada (F2): conversas, mensagens, respostas e mídia, sempre com RLS. */
@Injectable()
export class InboxService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(META_CLIENT) private readonly meta: MetaClient,
    private readonly audit: AuditService,
    private readonly media: MediaWorker,
  ) {}

  async list(
    tenantId: string,
    userId: string,
    opts: { filter: ConversationFilter; phoneNumberId?: string; q?: string; before?: string },
  ) {
    const where = [sql`true`];
    if (opts.filter === 'closed') where.push(sql`c.status = 'closed'`);
    else where.push(sql`c.status = 'open'`);
    if (opts.filter === 'mine') where.push(sql`c.assigned_user_id = ${userId}`);
    if (opts.filter === 'unassigned') where.push(sql`c.assigned_user_id is null`);
    if (opts.phoneNumberId) where.push(sql`c.phone_number_id = ${opts.phoneNumberId}`);
    if (opts.before) {
      const cur = decodeCursor(opts.before);
      where.push(sql`(c.last_message_at, c.id) < (${cur.ts}::timestamptz, ${cur.id}::uuid)`);
    }
    const q = opts.q?.trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      const digits = q.replace(/\D/g, '');
      where.push(
        digits.length >= 4
          ? sql`(c.profile_name ilike ${like} or c.wa_phone like ${`%${digits}%`})`
          : sql`c.profile_name ilike ${like}`,
      );
    }
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const rows = [
        ...(await tx.execute<ConvRow>(sql`
          ${CONV_SELECT}
           where ${sql.join(where, sql` and `)}
           order by c.last_message_at desc, c.id desc
           limit ${CONVERSATIONS_PAGE}`)),
      ];
      const last = rows[rows.length - 1];
      return {
        data: rows.map(conversationView),
        next:
          rows.length === CONVERSATIONS_PAGE && last ? encodeCursor(last.cursor_ts, last.id) : null,
      };
    });
  }

  /** Mensagens presas em "enviando" viram incertas e o modelo é estornado (o MediaWorker chama). */
  sweepStale(): Promise<number> {
    return sweepStaleSending(this.handle.db);
  }

  async summary(tenantId: string, userId: string) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [r] = [
        ...(await tx.execute<{ unread: number; mine: number }>(sql`
          select count(*) filter (where unread_count > 0)::int as unread,
                 count(*) filter (where assigned_user_id = ${userId})::int as mine
            from conversations where status = 'open'`)),
      ];
      return { unread: r?.unread ?? 0, mine: r?.mine ?? 0 };
    });
  }

  private async conv(tx: Tx, id: string): Promise<ConvRow> {
    const [r] = [...(await tx.execute<ConvRow>(sql`${CONV_SELECT} where c.id = ${id}`))];
    if (!r) {
      throw new AppError(HttpStatus.NOT_FOUND, 'conversation_not_found', 'Conversa não encontrada');
    }
    return r;
  }

  async get(tenantId: string, id: string) {
    return withTenant(this.handle.db, tenantId, async (tx) =>
      conversationView(await this.conv(tx, id)),
    );
  }

  async messages(tenantId: string, id: string, before?: string) {
    const cur = before ? decodeCursor(before) : null;
    return withTenant(this.handle.db, tenantId, async (tx) => {
      await this.conv(tx, id);
      const rows = [
        ...(await tx.execute<MsgRow>(sql`
          ${MSG_SELECT}
           where m.conversation_id = ${id}
             ${cur ? sql`and (m.created_at, m.id) < (${cur.ts}::timestamptz, ${cur.id}::uuid)` : sql``}
           order by m.created_at desc, m.id desc
           limit ${MESSAGES_PAGE}`)),
      ];
      const oldest = rows[rows.length - 1];
      return {
        data: rows.reverse().map(messageView),
        next:
          rows.length === MESSAGES_PAGE && oldest
            ? encodeCursor(oldest.cursor_ts, oldest.id)
            : null,
      };
    });
  }

  private async message(tx: Tx, id: string) {
    const [r] = [...(await tx.execute<MsgRow>(sql`${MSG_SELECT} where m.id = ${id}`))];
    if (!r)
      throw new AppError(HttpStatus.NOT_FOUND, 'message_not_found', 'Mensagem não encontrada');
    return messageView(r);
  }

  /** Token da conexão ativa da WABA do número da conversa. */
  private async connection(tx: Tx, conversationId: string) {
    const [r] = [
      ...(await tx.execute<{
        meta_phone_number_id: string;
        waba_id: string;
        token_enc: Buffer | null;
        app_secret_enc: Buffer | null;
      }>(sql`
        select p.meta_phone_number_id, p.waba_id, mc.access_token_enc as token_enc, mc.app_secret_enc
          from conversations c
          join phone_numbers p on p.id = c.phone_number_id
          join whatsapp_accounts w on w.id = p.waba_id
          left join meta_connections mc on mc.id = w.connection_id and mc.status = 'active'
         where c.id = ${conversationId}`)),
    ];
    if (!r?.token_enc) {
      throw new AppError(
        HttpStatus.CONFLICT,
        'connection_inactive',
        'A conexão com a Meta não está ativa: reconecte o WhatsApp',
      );
    }
    return {
      phoneId: r.meta_phone_number_id,
      wabaId: r.waba_id,
      api: this.meta.withToken(
        await decryptSecret(Buffer.from(r.token_enc), this.keys),
        r.app_secret_enc
          ? await decryptSecret(Buffer.from(r.app_secret_enc), this.keys)
          : undefined,
      ),
    };
  }

  /**
   * Responde na conversa. Texto e mídia só dentro da janela de 24 h (grátis na plataforma); modelo a
   * qualquer hora, com empresa aprovada e cobrado ao preço do plano (débito antes, estorno se a
   * Meta recusar). A mensagem é gravada como `sending` antes de ir para a Meta.
   */
  async send(tenantId: string, conversationId: string, input: SendInput, ctx: RequestContext) {
    const prep = await withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.conv(tx, conversationId);
      const link = await this.connection(tx, conversationId);
      const open =
        c.last_inbound_at !== null &&
        Date.now() - new Date(c.last_inbound_at).getTime() < WINDOW_MS;
      let body: string | null = null;
      let type: string;
      let replyWamid: string | null = null;
      let mediaId: string | null = null;
      let charge = 0;
      const payload: Record<string, unknown> = {};
      let tpl: Awaited<ReturnType<typeof this.templateFor>> | undefined;
      if (input.type === 'template') {
        tpl = await this.templateFor(tx, tenantId, c, link.wabaId, input);
        type = 'template';
        body = tpl.body;
        payload.template = { id: input.templateId, name: tpl.name, language: tpl.language };
        charge = await messagePrice(tx, tenantId);
        if (charge > 0) {
          await lockWallet(tx, tenantId);
          const balance = await walletBalance(tx, tenantId);
          if (balance < charge) {
            throw new AppError(
              HttpStatus.CONFLICT,
              'insufficient_balance',
              'Saldo insuficiente para enviar o modelo. Faça uma recarga.',
              { needed: charge, balance },
            );
          }
        }
      } else {
        if (!open) {
          throw new AppError(
            HttpStatus.CONFLICT,
            'window_closed',
            'Passaram 24 h desde a última mensagem do contato: envie um modelo aprovado',
          );
        }
        if (input.type === 'text') {
          type = 'text';
          body = input.text;
          if (input.replyTo) {
            const [q] = [
              ...(await tx.execute<{ wamid: string | null }>(sql`
                select wamid from inbox_messages
                 where id = ${input.replyTo} and conversation_id = ${conversationId}`)),
            ];
            replyWamid = q?.wamid ?? null;
          }
        } else {
          const kind = mediaKind(input.mime);
          if (!kind) {
            throw new AppError(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'media_type_not_allowed',
              'Tipo de arquivo não aceito pelo WhatsApp',
            );
          }
          if (input.data.length > SEND_MEDIA[kind].max) {
            throw new AppError(
              HttpStatus.UNPROCESSABLE_ENTITY,
              'media_too_large',
              `Arquivo grande demais (máximo ${SEND_MEDIA[kind].max / MB} MB para este tipo)`,
            );
          }
          type = kind;
          body = kind === 'audio' ? null : input.caption?.trim() || null;
          if (kind === 'document') payload.filename = input.filename;
          const [m] = [
            ...(await tx.execute<{ id: string }>(sql`
              insert into inbox_media (tenant_id, mime_type, sha256, size_bytes, filename, status)
              values (${tenantId}, ${input.mime.split(';')[0]}, ${createHash('sha256').update(input.data).digest('hex')},
                      ${input.data.length}, ${input.filename}, 'pending')
              returning id`)),
          ];
          mediaId = m?.id ?? null;
        }
      }
      const [row] = [
        ...(await tx.execute<{ id: string }>(sql`
          insert into inbox_messages
            (tenant_id, conversation_id, direction, type, body, payload, media_id, reply_to_wamid,
             status, sent_by, created_at)
          values (${tenantId}, ${conversationId}, 'out', ${type}, ${body}, ${JSON.stringify(payload)}::jsonb,
                  ${mediaId}, ${replyWamid}, 'sending', ${ctx.userId ?? null}, clock_timestamp())
          returning id`)),
      ];
      const messageId = row?.id as string;
      if (charge > 0) {
        await tx.execute(sql`
          insert into wallet_ledger (tenant_id, kind, amount_millis, note, created_by, inbox_message_id)
          values (${tenantId}, 'debit', ${-charge}, ${`Modelo ${tpl?.name} pela caixa de entrada`},
                  ${ctx.userId ?? null}, ${messageId})`);
      }
      return { c, link, messageId, mediaId, replyWamid, tpl, charge, body };
    });

    const { c, link, messageId } = prep;
    const dest = c.wa_phone ? { to: c.wa_phone } : { recipient: c.wa_user_id as string };
    let wamid: string | undefined;
    let failure: { code: number | null; message: string; uncertain: boolean } | undefined;
    try {
      if (input.type === 'media') {
        const key = await this.media.store.put(tenantId, prep.mediaId as string, input.data);
        await withTenant(this.handle.db, tenantId, (tx) =>
          tx.execute(sql`
            update inbox_media set status = 'stored', storage_key = ${key}, updated_at = now()
             where id = ${prep.mediaId}`),
        );
      }
      if (input.type === 'text') {
        ({ wamid } = await link.api.sendMessage(link.phoneId, {
          ...dest,
          type: 'text',
          text: input.text,
          replyTo: prep.replyWamid ?? undefined,
        }));
      } else if (input.type === 'media') {
        const kind = mediaKind(input.mime) as keyof typeof SEND_MEDIA;
        const up = await link.api.uploadMedia(link.phoneId, {
          data: input.data,
          mime: input.mime.split(';')[0] as string,
          filename: input.filename,
        });
        await withTenant(this.handle.db, tenantId, (tx) =>
          tx.execute(
            sql`update inbox_media set meta_media_id = ${up.id} where id = ${prep.mediaId}`,
          ),
        );
        ({ wamid } = await link.api.sendMessage(
          link.phoneId,
          kind === 'audio'
            ? { ...dest, type: 'audio', mediaId: up.id }
            : kind === 'document'
              ? {
                  ...dest,
                  type: 'document',
                  mediaId: up.id,
                  caption: prep.body ?? undefined,
                  filename: input.filename,
                }
              : { ...dest, type: kind, mediaId: up.id, caption: prep.body ?? undefined },
        ));
      } else {
        const t = prep.tpl as NonNullable<typeof prep.tpl>;
        ({ wamid } = await link.api.sendTemplate(link.phoneId, {
          to: `+${c.wa_phone}`,
          name: t.name,
          language: t.language,
          bodyParameters: t.params.params,
          header: t.params.header,
          buttons: t.params.buttons,
        }));
      }
    } catch (err) {
      const info = classifyMetaError(err);
      const code = err instanceof MetaApiError ? err.code : null;
      const uncertain = info.action === 'uncertain';
      failure = {
        code,
        uncertain,
        message: uncertain
          ? UNCERTAIN_TEXT
          : code === 131047
            ? WINDOW_CLOSED_TEXT
            : `${info.description}${code ? ` (código ${code})` : ''}`,
      };
    }

    return withTenant(this.handle.db, tenantId, async (tx) => {
      if (failure) {
        await tx.execute(sql`
          update inbox_messages set status = ${failure.uncertain ? 'uncertain' : 'failed'},
                 error_code = ${failure.code}, error_message = ${failure.message}
           where id = ${messageId}`);
        if (failure.code === 131047) {
          // a Meta diz que a janela fechou: o painel passa a pedir modelo
          await tx.execute(sql`
            update conversations set last_inbound_at = least(last_inbound_at, now() - interval '24 hours')
             where id = ${conversationId}`);
        }
        if (prep.charge > 0) {
          await refundInboxCharge(
            tx,
            tenantId,
            messageId,
            failure.uncertain
              ? 'Estorno: a Meta não confirmou o modelo da caixa de entrada'
              : 'Estorno: a Meta recusou o modelo da caixa de entrada',
          );
        }
      } else {
        await tx.execute(sql`
          update inbox_messages set status = 'accepted', wamid = ${wamid as string} where id = ${messageId}`);
        const label =
          prep.body ??
          (input.type === 'media'
            ? input.filename
            : input.type === 'template'
              ? (prep.tpl?.name ?? 'Modelo')
              : '');
        await tx.execute(sql`
          update conversations set last_message_at = now(), last_preview = ${preview(`Você: ${label}`)},
                 status = 'open', updated_at = now()
           where id = ${conversationId}`);
      }
      await notifyInbox(tx, tenantId, conversationId);
      return this.message(tx, messageId);
    });
  }

  /** Modelo aprovado da WABA do número; respeita a supressão para marketing. */
  private async templateFor(
    tx: Tx,
    tenantId: string,
    c: ConvRow,
    wabaId: string,
    input: Extract<SendInput, { type: 'template' }>,
  ) {
    const [t] = [
      ...(await tx.execute<{ approval: string }>(sql`
        select approval_status as approval from tenants where id = ${tenantId}`)),
    ];
    if (t?.approval !== 'approved') {
      throw new AppError(
        HttpStatus.CONFLICT,
        'tenant_not_approved',
        'Sua empresa ainda está em análise. O envio de modelos libera assim que for aprovada.',
      );
    }
    if (!c.wa_phone) {
      throw new AppError(
        HttpStatus.CONFLICT,
        'phone_required',
        'Este contato usa nome de usuário sem telefone: só dá para responder dentro da janela de 24 h',
      );
    }
    const [tpl] = [
      ...(await tx.execute<{
        name: string;
        language: string;
        status: string;
        waba_id: string;
        components: unknown;
        parameter_format: string | null;
        category: string | null;
      }>(sql`
        select name, language, status, waba_id, components, parameter_format, category
          from message_templates where id = ${input.templateId}`)),
    ];
    if (!tpl)
      throw new AppError(HttpStatus.NOT_FOUND, 'template_not_found', 'Modelo não encontrado');
    if (tpl.status !== 'APPROVED') {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'template_not_approved',
        `O modelo "${tpl.name}" não está aprovado pela Meta`,
      );
    }
    if (tpl.waba_id !== wabaId) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'template_phone_mismatch',
        'O modelo precisa ser da mesma conta de WhatsApp do número da conversa',
      );
    }
    if (String(tpl.category).toUpperCase() === 'MARKETING') {
      const n = normalizePhone(`+${c.wa_phone}`);
      if (n.ok) {
        const [s] = [
          ...(await tx.execute(sql`
            select 1 from suppressions
             where phone_hash = ${hashPhone(n.e164, this.config.PHONE_HASH_PEPPER, tenantId)}`)),
        ];
        if (s) {
          throw new AppError(
            HttpStatus.CONFLICT,
            'contact_suppressed',
            'O contato pediu para não receber mensagens de marketing',
          );
        }
      }
    }
    const analysis = analyzeTemplate(tpl.components, tpl.parameter_format, tpl.category);
    if (analysis.unsupported) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'template_not_supported',
        analysis.unsupported,
      );
    }
    const params = resolveParams(
      analysis,
      input.variables,
      { name: c.profile_name ?? 'cliente', attributes: {} },
      input.templateParams,
    );
    if (!params.ok) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'variables_missing', params.reason);
    }
    const values: Record<string, string> = {};
    params.params.forEach((p, i) => {
      values[p.name ?? analysis.placeholders[i] ?? String(i + 1)] = p.text;
    });
    return {
      name: tpl.name,
      language: tpl.language,
      params,
      body: renderBody(analysis, values),
    };
  }

  /** Zera as não lidas e avisa a Meta (dois tracinhos azuis); falha da Meta não impede. */
  async markRead(tenantId: string, conversationId: string) {
    const r = await withTenant(this.handle.db, tenantId, async (tx) => {
      await this.conv(tx, conversationId);
      await tx.execute(sql`
        update conversations set unread_count = 0, updated_at = now() where id = ${conversationId}`);
      await notifyInbox(tx, tenantId, conversationId);
      const [last] = [
        ...(await tx.execute<{ wamid: string }>(sql`
          select wamid from inbox_messages
           where conversation_id = ${conversationId} and direction = 'in' and wamid is not null
             and created_at > now() - interval '30 days'
           order by created_at desc limit 1`)),
      ];
      if (!last) return null;
      try {
        return { wamid: last.wamid, link: await this.connection(tx, conversationId) };
      } catch {
        return null;
      }
    });
    if (r) await r.link.api.markRead(r.link.phoneId, r.wamid).catch(() => undefined);
    return { ok: true };
  }

  async assign(
    tenantId: string,
    conversationId: string,
    userId: string | null,
    actor: { userId: string; canManage: boolean },
    ctx: RequestContext,
  ) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.conv(tx, conversationId);
      const touchesOthers =
        (userId !== null && userId !== actor.userId) ||
        (c.assigned_user_id !== null && c.assigned_user_id !== actor.userId);
      if (touchesOthers && !actor.canManage) {
        throw new AppError(
          HttpStatus.FORBIDDEN,
          'forbidden',
          'Só administradores atribuem conversas a outras pessoas',
        );
      }
      if (userId) {
        const [ok] = [
          ...(await tx.execute(sql`
            select 1 from users u
             where u.id = ${userId} and u.status = 'active'
               and (u.kind = 'platform' or exists (
                 select 1 from tenant_members m where m.user_id = u.id and m.tenant_id = ${tenantId}))`)),
        ];
        if (!ok) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'invalid_assignee',
            'Escolha alguém da equipe desta empresa',
          );
        }
      }
      await tx.execute(sql`
        update conversations set assigned_user_id = ${userId}, updated_at = now() where id = ${conversationId}`);
      await this.audit.record(
        ctx,
        {
          action: 'conversation.assign',
          entityType: 'conversation',
          entityId: conversationId,
          tenantId,
          before: { assignedUserId: c.assigned_user_id },
          after: { assignedUserId: userId },
        },
        tx,
      );
      await notifyInbox(tx, tenantId, conversationId);
      return conversationView(await this.conv(tx, conversationId));
    });
  }

  async setStatus(
    tenantId: string,
    conversationId: string,
    status: 'open' | 'closed',
    ctx: RequestContext,
  ) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const c = await this.conv(tx, conversationId);
      await tx.execute(sql`
        update conversations set status = ${status},
               unread_count = ${status === 'closed' ? 0 : sql`unread_count`}, updated_at = now()
         where id = ${conversationId}`);
      await this.audit.record(
        ctx,
        {
          action: status === 'closed' ? 'conversation.close' : 'conversation.reopen',
          entityType: 'conversation',
          entityId: conversationId,
          tenantId,
          before: { status: c.status },
          after: { status },
        },
        tx,
      );
      await notifyInbox(tx, tenantId, conversationId);
      return conversationView(await this.conv(tx, conversationId));
    });
  }

  /** Nota interna: fica só no painel, nunca vai para a Meta. */
  async addNote(tenantId: string, conversationId: string, text: string, ctx: RequestContext) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      await this.conv(tx, conversationId);
      const [row] = [
        ...(await tx.execute<{ id: string }>(sql`
          insert into inbox_messages (tenant_id, conversation_id, direction, type, body, status, sent_by, created_at)
          values (${tenantId}, ${conversationId}, 'note', 'note', ${text}, 'received', ${ctx.userId ?? null},
                  clock_timestamp())
          returning id`)),
      ];
      await notifyInbox(tx, tenantId, conversationId);
      return this.message(tx, row?.id as string);
    });
  }

  /** Arquivo de mídia guardado (recebido ou enviado). */
  async mediaFile(tenantId: string, mediaId: string) {
    const r = await withTenant(this.handle.db, tenantId, async (tx) => {
      const [m] = [
        ...(await tx.execute<{
          status: string;
          mime_type: string;
          filename: string | null;
          storage_key: string | null;
        }>(sql`
          select status, mime_type, filename, storage_key from inbox_media where id = ${mediaId}`)),
      ];
      return m;
    });
    if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'media_not_found', 'Arquivo não encontrado');
    if (r.status === 'failed') {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        'media_failed',
        'Não foi possível baixar este arquivo da Meta',
      );
    }
    if (r.status !== 'stored' || !r.storage_key) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        'media_pending',
        'O arquivo ainda está sendo baixado',
      );
    }
    const filename =
      (r.filename ?? 'arquivo')
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .replace(/[^A-Za-z0-9._-]+/g, '_')
        .slice(0, 100) || 'arquivo';
    return { mime: r.mime_type, filename, stream: this.media.store.open(r.storage_key) };
  }
}
