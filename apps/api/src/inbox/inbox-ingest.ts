import { orm, type Tx } from '@bm/db';

const { sql } = orm;
type Value = Record<string, unknown>;

const MEDIA_TYPES = new Set(['image', 'audio', 'video', 'document', 'sticker']);
const MEDIA_ICON: Record<string, string> = {
  image: '📷',
  audio: '🎤',
  video: '🎥',
  document: '📄',
  sticker: '💟',
};
const MEDIA_LABEL: Record<string, string> = {
  image: 'Foto',
  audio: 'Áudio',
  video: 'Vídeo',
  document: 'Documento',
  sticker: 'Figurinha',
};

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Value) : {});
const clip = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Conteúdo de uma mensagem recebida, por tipo (docs/10 §15 "Entrada"). */
export function parseInbound(m: Value): {
  type: string;
  body: string | null;
  payload: Value;
  media?: { metaId: string; mime: string; sha256?: string; filename?: string };
  preview: string;
} {
  const type = str(m.type) ?? 'unknown';
  const c = obj(m[type]);
  if (type === 'text') {
    const body = String(c.body ?? '');
    return { type, body, payload: {}, preview: clip(body) };
  }
  if (MEDIA_TYPES.has(type)) {
    const caption = str(c.caption);
    const filename = str(c.filename);
    const payload: Value = {};
    if (type === 'audio') payload.voice = c.voice === true;
    if (type === 'sticker') payload.animated = c.animated === true;
    const label = caption ?? (type === 'document' && filename ? filename : MEDIA_LABEL[type]);
    return {
      type,
      body: caption ?? null,
      payload,
      media: str(c.id)
        ? {
            metaId: c.id as string,
            mime: str(c.mime_type) ?? 'application/octet-stream',
            sha256: str(c.sha256),
            filename,
          }
        : undefined,
      preview: clip(`${MEDIA_ICON[type]} ${label}`),
    };
  }
  if (type === 'location') {
    const location = {
      latitude: Number(c.latitude),
      longitude: Number(c.longitude),
      name: str(c.name),
      address: str(c.address),
      url: str(c.url),
    };
    const label = location.name ?? location.address ?? 'Localização';
    return { type, body: label, payload: { location }, preview: clip(`📍 ${label}`) };
  }
  if (type === 'contacts') {
    const list = Array.isArray(m.contacts) ? (m.contacts as Value[]) : [];
    const name = str(obj(list[0]?.name).formatted_name) ?? 'Contato';
    return { type, body: name, payload: { contacts: list }, preview: clip(`👤 ${name}`) };
  }
  if (type === 'interactive') {
    const kind = str(c.type) ?? 'button_reply';
    const r = obj(c[kind]);
    const title = str(r.title) ?? '';
    return {
      type,
      body: title,
      payload: { interactive: { kind, id: str(r.id), title, description: str(r.description) } },
      preview: clip(title),
    };
  }
  if (type === 'button') {
    const text = str(c.text) ?? str(c.payload) ?? '';
    return {
      type,
      body: text,
      payload: { button: { payload: str(c.payload) } },
      preview: clip(text),
    };
  }
  if (type === 'reaction') {
    const emoji = str(c.emoji);
    return {
      type,
      body: emoji ?? null,
      payload: { reaction: { messageId: str(c.message_id), emoji } },
      preview: emoji ? `Reagiu com ${emoji}` : 'Removeu a reação',
    };
  }
  // unsupported e tipos novos: guarda os erros/tipo para mostrar "mensagem não suportada"
  return {
    type: type === 'unsupported' ? 'unsupported' : type,
    body: null,
    payload: {
      errors: Array.isArray(m.errors) ? m.errors : undefined,
      unsupported: str(obj(m.unsupported).type),
    },
    preview: 'Mensagem não suportada',
  };
}

/**
 * Grava uma mensagem recebida na caixa de entrada (dentro da transação do webhook, com RLS).
 * Conversa = número da empresa × contato (BSUID e/ou telefone; o que faltar é completado).
 * Idempotente pelo wamid: o mesmo webhook de novo não duplica nem soma não lidas.
 */
export async function ingestInbound(
  tx: Tx,
  tenantId: string,
  value: Value,
  m: Value,
): Promise<{ conversationId: string; inserted: boolean; waPhone: string | null } | null> {
  const metaPhoneId = str(obj(value.metadata).phone_number_id);
  const wamid = str(m.id);
  if (!metaPhoneId || !wamid) return null;
  const [phone] = [
    ...(await tx.execute<{ id: string }>(sql`
      select id from phone_numbers where meta_phone_number_id = ${metaPhoneId}`)),
  ];
  if (!phone) return null;
  const from = str(m.from)?.replace(/\D/g, '') || undefined;
  const userId = str(m.from_user_id);
  if (!from && !userId) return null;
  const contacts = Array.isArray(value.contacts) ? (value.contacts as Value[]) : [];
  const contact =
    contacts.find((c) => (userId && c.user_id === userId) || (from && c.wa_id === from)) ??
    contacts[0];
  const profileName = str(obj(contact?.profile).name) ?? null;
  const at = Number(m.timestamp) > 0 ? new Date(Number(m.timestamp) * 1000) : new Date();
  const atIso = at.toISOString();

  const find = async () =>
    [
      ...(await tx.execute<{ id: string; wa_user_id: string | null; wa_phone: string | null }>(sql`
        select id, wa_user_id, wa_phone from conversations
         where phone_number_id = ${phone.id}
           and (wa_user_id = ${userId ?? null} or wa_phone = ${from ?? null})
         order by (wa_user_id is not distinct from ${userId ?? null}) desc
         limit 1 for update`)),
    ][0];
  let conv = await find();
  if (!conv) {
    await tx.execute(sql`
      insert into conversations (tenant_id, phone_number_id, wa_user_id, wa_phone, profile_name)
      values (${tenantId}, ${phone.id}, ${userId ?? null}, ${from ?? null}, ${profileName})
      on conflict do nothing`);
    conv = await find();
    if (!conv) return null;
  }
  // completa a identidade (sem tomar o telefone/BSUID de outra conversa do mesmo número)
  if ((!conv.wa_user_id && userId) || (!conv.wa_phone && from)) {
    await tx.execute(sql`
      update conversations c
         set wa_user_id = coalesce(c.wa_user_id, case when not exists (
               select 1 from conversations o where o.phone_number_id = c.phone_number_id
                  and o.wa_user_id = ${userId ?? null}) then ${userId ?? null}::text end),
             wa_phone = coalesce(c.wa_phone, case when not exists (
               select 1 from conversations o where o.phone_number_id = c.phone_number_id
                  and o.wa_phone = ${from ?? null}) then ${from ?? null}::text end)
       where c.id = ${conv.id}`);
  }

  const parsed = parseInbound(m);
  const ctxId = str(obj(m.context).id);
  const payload: Value = { ...parsed.payload };
  if (ctxId) {
    const [camp] = [
      ...(await tx.execute<{ id: string; name: string }>(sql`
        select c.id, c.name from campaign_recipients r join campaigns c on c.id = r.campaign_id
         where r.wamid = ${ctxId} limit 1`)),
    ];
    if (camp) payload.campaign = { id: camp.id, name: camp.name };
  }
  let mediaId: string | null = null;
  const [exists] = [
    ...(await tx.execute(sql`select 1 from inbox_messages where wamid = ${wamid}`)),
  ];
  if (exists) {
    return { conversationId: conv.id, inserted: false, waPhone: conv.wa_phone ?? from ?? null };
  }
  if (parsed.media) {
    const [row] = [
      ...(await tx.execute<{ id: string }>(sql`
        insert into inbox_media (tenant_id, meta_media_id, mime_type, sha256, filename)
        values (${tenantId}, ${parsed.media.metaId}, ${parsed.media.mime},
                ${parsed.media.sha256 ?? null}, ${parsed.media.filename ?? null})
        returning id`)),
    ];
    mediaId = row?.id ?? null;
    await tx.execute(sql`
      insert into media_download_queue (media_id, tenant_id) values (${mediaId}, ${tenantId})`);
  }
  const ins = [
    ...(await tx.execute<{ id: string }>(sql`
      insert into inbox_messages
        (tenant_id, conversation_id, direction, wamid, type, body, payload, media_id,
         reply_to_wamid, status, created_at)
      values (${tenantId}, ${conv.id}, 'in', ${wamid}, ${parsed.type}, ${parsed.body},
              ${JSON.stringify({ ...payload, metaTimestamp: atIso })}::jsonb, ${mediaId},
              ${ctxId ?? null}, 'received', clock_timestamp())
      on conflict (wamid) do nothing
      returning id`)),
  ];
  if (!ins.length) {
    return { conversationId: conv.id, inserted: false, waPhone: conv.wa_phone ?? from ?? null };
  }
  // reação não abre a janela de atendimento (a doc fala de "messages you"; conservador ⚠️)
  const opensWindow = parsed.type !== 'reaction';
  await tx.execute(sql`
    update conversations
       set unread_count = unread_count + 1,
           status = 'open',
           profile_name = coalesce(${profileName}, profile_name),
           last_inbound_at = ${opensWindow ? sql`greatest(coalesce(last_inbound_at, ${atIso}::timestamptz), ${atIso}::timestamptz)` : sql`last_inbound_at`},
           last_message_at = now(),
           last_preview = ${parsed.preview},
           updated_at = now()
     where id = ${conv.id}`);
  return { conversationId: conv.id, inserted: true, waPhone: conv.wa_phone ?? from ?? null };
}

/** Nota interna ou aviso do sistema numa conversa (nunca sai para a Meta). */
export async function addSystemNote(
  tx: Tx,
  tenantId: string,
  conversationId: string,
  body: string,
): Promise<void> {
  await tx.execute(sql`
    insert into inbox_messages (tenant_id, conversation_id, direction, type, body, status, created_at)
    values (${tenantId}, ${conversationId}, 'note', 'system', ${body}, 'received', clock_timestamp())`);
}

/** Avisa os painéis abertos (SSE) que a conversa mudou; entregue no commit da transação. */
export async function notifyInbox(tx: Tx, tenantId: string, conversationId: string) {
  await tx.execute(sql`
    select pg_notify('inbox', ${JSON.stringify({ t: tenantId, c: conversationId })})`);
}
