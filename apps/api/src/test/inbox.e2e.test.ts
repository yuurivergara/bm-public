import { createMetaSim, type MetaSim } from '@bm/meta-sim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SessionService } from '../auth/session.service';
import { InboxService } from '../inbox/inbox.service';
import { InboxEvents } from '../inbox/inbox-events.service';
import { MediaWorker } from '../inbox/media-worker.service';
import { WebhookProcessor } from '../webhooks/webhook-processor.service';
import { createHarness, type Harness, META_APP_SECRET, META_GRAPH_VERSION } from './harness';

/** F2 — caixa de entrada: webhook → conversas e mensagens (docs/10 §15). */
let sim: MetaSim;
let h: Harness;
let owner: string;
let tenantId: string;
let webhookUrl: string;

const IDS = { biz: '506914307656900', waba: '102290129340900', pn: '106540352242900' };

let seq = 0;
const newPhone = () => `55119${String(7000_0000 + seq++).padStart(8, '0')}`;

async function inbound(body: Record<string, unknown>): Promise<string> {
  const r = await sim.app.inject({
    method: 'POST',
    url: '/_sim/inbound',
    payload: { phoneId: IDS.pn, url: webhookUrl, ...body },
  });
  expect(r.statusCode, r.body).toBe(200);
  await h.app.get(WebhookProcessor).drain();
  return r.json().wamid as string;
}

type Conv = {
  id: string;
  wa_user_id: string | null;
  wa_phone: string | null;
  profile_name: string | null;
  unread_count: number;
  status: string;
  last_preview: string | null;
  last_inbound_at: Date | null;
};
const convs = (where: { phone?: string; user?: string }) =>
  h.admin<Conv[]>`
    select id, wa_user_id, wa_phone, profile_name, unread_count, status, last_preview, last_inbound_at
      from conversations
     where tenant_id = ${tenantId}
       and (wa_phone = ${where.phone ?? ''} or wa_user_id = ${where.user ?? ''})`;
type Msg = {
  id: string;
  direction: string;
  type: string;
  body: string | null;
  payload: Record<string, unknown>;
  media_id: string | null;
  reply_to_wamid: string | null;
  status: string;
  wamid: string | null;
};
const msgs = (conversationId: string) =>
  h.admin<Msg[]>`
    select id, direction, type, body, payload, media_id, reply_to_wamid, status, wamid
      from inbox_messages where conversation_id = ${conversationId} order by created_at, id`;

beforeAll(async () => {
  sim = createMetaSim({ appSecret: META_APP_SECRET, graphVersion: META_GRAPH_VERSION });
  const simUrl = await sim.app.listen({ host: '127.0.0.1', port: 0 });
  h = await createHarness({ metaBaseUrl: simUrl });
  await h.app.listen(0, '127.0.0.1');
  webhookUrl = `${(await h.app.getUrl()).replace('[::1]', '127.0.0.1')}/webhooks/meta`;
  owner = await h.login(await h.createUser('owner'));
  const { token } = sim.state.addFixture(
    {
      business: { id: IDS.biz, name: 'Loja Caixa' },
      wabas: [
        {
          id: IDS.waba,
          name: 'Loja Caixa',
          phone_numbers: [
            {
              id: IDS.pn,
              display_phone_number: '+55 11 90000-0900',
              verified_name: 'Loja Caixa',
              quality_rating: 'GREEN',
              status: 'CONNECTED',
            },
          ],
        },
      ],
    },
    sim.appId,
  );
  tenantId = (
    await h.app.inject({
      method: 'POST',
      url: '/api/v1/tenants',
      headers: { cookie: owner },
      payload: { name: 'Loja Caixa' },
    })
  ).json().id;
  const c = await h.app.inject({
    method: 'POST',
    url: `/api/v1/tenants/${tenantId}/assets/partner-share`,
    headers: { cookie: owner },
    payload: { businessId: IDS.biz, wabaId: IDS.waba, accessToken: token },
  });
  expect(c.statusCode, c.body).toBe(201);
});
afterAll(async () => {
  await h?.close();
  await sim?.app.close();
});

describe('entrada pelo webhook', () => {
  it('texto cria a conversa com o nome do perfil e 1 não lida; reenvio não duplica', async () => {
    const from = newPhone();
    const events: string[] = [];
    const off = h.app.get(InboxEvents).subscribe(tenantId, (e) => events.push(e.conversationId));
    const before = Date.now();
    await inbound({ from, name: 'Ana Souza', text: 'Oi, tem o curso?' });
    const [c] = await convs({ phone: from });
    expect(c).toMatchObject({
      wa_phone: from,
      wa_user_id: `BR.${from}`,
      profile_name: 'Ana Souza',
      unread_count: 1,
      status: 'open',
      last_preview: 'Oi, tem o curso?',
    });
    expect(c?.last_inbound_at?.getTime()).toBeGreaterThanOrEqual(before - 2000);
    const [m] = await msgs(c?.id as string);
    expect(m).toMatchObject({
      direction: 'in',
      type: 'text',
      body: 'Oi, tem o curso?',
      status: 'received',
    });

    // a Meta reenvia a mesma mensagem num outro evento: nada muda
    const wamid = m?.wamid as string;
    await h.admin`
      insert into webhook_events (source, object, field, entry_id, dedupe_key, payload)
      select source, object, field, entry_id, dedupe_key || '-de-novo', payload
        from webhook_events where payload::text like ${`%${wamid}%`}`;
    await h.app.get(WebhookProcessor).drain();
    expect(await msgs(c?.id as string)).toHaveLength(1);
    expect((await convs({ phone: from }))[0]?.unread_count).toBe(1);

    await new Promise((r) => setTimeout(r, 300));
    off();
    expect(events).toContain(c?.id);
  });

  it('só com BSUID cria a conversa; depois com telefone completa a mesma', async () => {
    const from = newPhone();
    const userId = `BR.u${from}`;
    await inbound({ userId, noPhone: true, name: 'Bia', text: 'oi' });
    const [c1] = await convs({ user: userId });
    expect(c1).toMatchObject({ wa_user_id: userId, wa_phone: null, profile_name: 'Bia' });
    await inbound({ userId, from, name: 'Bia', text: 'meu número' });
    const all = await convs({ user: userId, phone: from });
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: c1?.id, wa_phone: from, unread_count: 2 });
  });

  it('imagem cria mídia pendente e entra na fila de download', async () => {
    const from = newPhone();
    await inbound({
      from,
      type: 'image',
      caption: 'olha o comprovante',
      media: { mime: 'image/jpeg', data: Buffer.from('jpeg-bytes').toString('base64') },
    });
    const [c] = await convs({ phone: from });
    const [m] = await msgs(c?.id as string);
    expect(m).toMatchObject({ type: 'image', body: 'olha o comprovante' });
    expect(c?.last_preview).toBe('📷 olha o comprovante');
    const [media] = await h.admin<{ status: string; mime_type: string; meta_media_id: string }[]>`
      select status, mime_type, meta_media_id from inbox_media where id = ${m?.media_id as string}`;
    expect(media).toMatchObject({ status: 'pending', mime_type: 'image/jpeg' });
    expect(media?.meta_media_id).toBeTruthy();
    const q =
      await h.admin`select 1 from media_download_queue where media_id = ${m?.media_id as string}`;
    expect(q).toHaveLength(1);
  });

  it('reação, localização e resposta de botão ficam gravadas', async () => {
    const from = newPhone();
    const first = await inbound({ from, text: 'oi' });
    await inbound({ from, type: 'reaction', reaction: { messageId: first, emoji: '👍' } });
    await inbound({
      from,
      type: 'location',
      location: { latitude: -23.5, longitude: -46.6, name: 'Loja', address: 'Rua A, 1' },
    });
    await inbound({ from, type: 'interactive', interactive: { id: 'quero', title: 'Quero' } });
    const [c] = await convs({ phone: from });
    const all = await msgs(c?.id as string);
    expect(all.map((m) => m.type)).toEqual(['text', 'reaction', 'location', 'interactive']);
    expect(all[1]).toMatchObject({ body: '👍' });
    expect(all[1]?.payload).toMatchObject({ reaction: { messageId: first, emoji: '👍' } });
    expect(all[2]?.payload).toMatchObject({ location: { latitude: -23.5, name: 'Loja' } });
    expect(all[3]).toMatchObject({ body: 'Quero' });
    expect(all[3]?.payload).toMatchObject({ interactive: { kind: 'button_reply', id: 'quero' } });
  });

  it('"sair" suprime o contato e grava uma nota do sistema', async () => {
    const from = newPhone();
    await inbound({ from, text: 'Sair' });
    const [c] = await convs({ phone: from });
    const all = await msgs(c?.id as string);
    expect(all.map((m) => [m.direction, m.type])).toEqual([
      ['in', 'text'],
      ['note', 'system'],
    ]);
    expect(all[1]?.body).toBe('Pediu para não receber mais mensagens de marketing');
    const s = await h.admin`select 1 from suppressions where tenant_id = ${tenantId}
                             and phone_masked like ${`%${from.slice(-4)}`}`;
    expect(s).toHaveLength(1);
  });

  it('conversa fechada reabre quando o contato escreve', async () => {
    const from = newPhone();
    await inbound({ from, text: 'oi' });
    const [c] = await convs({ phone: from });
    await h.admin`update conversations set status = 'closed', unread_count = 0 where id = ${c?.id as string}`;
    await inbound({ from, text: 'voltei' });
    expect((await convs({ phone: from }))[0]).toMatchObject({ status: 'open', unread_count: 1 });
  });

  it('status de uma mensagem enviada pela caixa atualiza sem regredir', async () => {
    const from = newPhone();
    await inbound({ from, text: 'oi' });
    const [c] = await convs({ phone: from });
    const wamid = `wamid.caixa${from}`;
    await h.admin`
      insert into inbox_messages (tenant_id, conversation_id, direction, wamid, type, body, status)
      values (${tenantId}, ${c?.id as string}, 'out', ${wamid}, 'text', 'Olá!', 'accepted')`;
    sim.state.serviceMessages.set(wamid, {
      wamid,
      phoneId: IDS.pn,
      wabaId: IDS.waba,
      to: from,
      type: 'text',
      content: { body: 'Olá!' },
      at: new Date().toISOString(),
    });
    const status = async (s: string, errorCode?: number) => {
      const r = await sim.app.inject({
        method: 'POST',
        url: `/_sim/messages/${wamid}/status`,
        payload: { status: s, errorCode, url: webhookUrl },
      });
      expect(r.statusCode, r.body).toBe(200);
      await h.app.get(WebhookProcessor).drain();
      return (
        await h.admin<{ status: string; error_message: string | null }[]>`
        select status, error_message from inbox_messages where wamid = ${wamid}`
      )[0];
    };
    expect(await status('read')).toMatchObject({ status: 'read' });
    expect(await status('delivered')).toMatchObject({ status: 'read' });

    const wamid2 = `wamid.caixa2${from}`;
    await h.admin`
      insert into inbox_messages (tenant_id, conversation_id, direction, wamid, type, body, status)
      values (${tenantId}, ${c?.id as string}, 'out', ${wamid2}, 'text', 'Olá!', 'accepted')`;
    sim.state.serviceMessages.set(wamid2, {
      wamid: wamid2,
      phoneId: IDS.pn,
      wabaId: IDS.waba,
      to: from,
      type: 'text',
      content: {},
      at: new Date().toISOString(),
    });
    const r = await sim.app.inject({
      method: 'POST',
      url: `/_sim/messages/${wamid2}/status`,
      payload: { status: 'failed', errorCode: 131047, url: webhookUrl },
    });
    expect(r.statusCode).toBe(200);
    await h.app.get(WebhookProcessor).drain();
    const [f] = await h.admin<{ status: string; error_code: number; error_message: string }[]>`
      select status, error_code, error_message from inbox_messages where wamid = ${wamid2}`;
    expect(f).toMatchObject({
      status: 'failed',
      error_code: 131047,
      error_message: 'A janela de 24 h fechou: envie um modelo',
    });
  });
});

describe('mídia recebida (download e entrega)', () => {
  const image = async (bytes: string) => {
    const from = newPhone();
    await inbound({
      from,
      type: 'image',
      media: { mime: 'image/png', data: Buffer.from(bytes).toString('base64') },
    });
    const [c] = await convs({ phone: from });
    const [m] = await msgs(c?.id as string);
    return m?.media_id as string;
  };
  const get = (mediaId: string, tenant = tenantId) =>
    h.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${tenant}/inbox/media/${mediaId}`,
      headers: { cookie: owner },
    });

  it('baixa, guarda e serve os mesmos bytes e o tipo; antes disso responde media_pending', async () => {
    const id = await image('png-de-verdade');
    const pending = await get(id);
    expect(pending.statusCode).toBe(404);
    expect(pending.json().code).toBe('media_pending');
    expect(await h.app.get(MediaWorker).drainOnce()).toBeGreaterThanOrEqual(1);
    const r = await get(id);
    expect(r.statusCode, r.body).toBe(200);
    expect(r.headers['content-type']).toBe('image/png');
    expect(r.headers['cache-control']).toBe('private, max-age=86400');
    expect(r.rawPayload.toString()).toBe('png-de-verdade');
    const q = await h.admin`select 1 from media_download_queue where media_id = ${id}`;
    expect(q).toHaveLength(0);
  });

  it('sha256 diferente: tenta de novo mais tarde', async () => {
    const id = await image('conteudo');
    await h.admin`update inbox_media set sha256 = 'outro' where id = ${id}`;
    await h.app.get(MediaWorker).drainOnce();
    const [m] = await h.admin<
      { status: string }[]
    >`select status from inbox_media where id = ${id}`;
    const [q] = await h.admin<{ attempts: number; later: boolean }[]>`
      select attempts, next_at > now() as later from media_download_queue where media_id = ${id}`;
    expect(m?.status).toBe('pending');
    expect(q).toMatchObject({ attempts: 1, later: true });
  });

  it('erro depois de 7 dias da chegada: desiste e marca failed', async () => {
    const id = await image('velho');
    await h.admin`update inbox_media set sha256 = 'outro', created_at = now() - interval '8 days'
                   where id = ${id}`;
    await h.app.get(MediaWorker).drainOnce();
    const [m] = await h.admin<{ status: string; error: string }[]>`
      select status, error from inbox_media where id = ${id}`;
    expect(m?.status).toBe('failed');
    expect(m?.error).toBeTruthy();
    expect(await h.admin`select 1 from media_download_queue where media_id = ${id}`).toHaveLength(
      0,
    );
  });

  it('mídia de outra empresa: 404', async () => {
    const id = await image('segredo');
    await h.app.get(MediaWorker).drainOnce();
    const other = (
      await h.app.inject({
        method: 'POST',
        url: '/api/v1/tenants',
        headers: { cookie: owner },
        payload: { name: 'Outra empresa' },
      })
    ).json().id as string;
    const r = await get(id, other);
    expect(r.statusCode).toBe(404);
  });
});

describe('API da caixa', () => {
  const api = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    payload?: unknown,
    cookie = owner,
  ) =>
    h.app.inject({
      method,
      url: `/api/v1/tenants/${tenantId}/inbox${url}`,
      headers: { cookie },
      payload: payload as object,
    });
  const convOf = async (from: string) => (await convs({ phone: from }))[0] as Conv;
  const fresh = async (text = 'oi', name = 'Cliente') => {
    const from = newPhone();
    await inbound({ from, name, text });
    return { from, conv: await convOf(from) };
  };
  let agent: { id: string; cookie: string };
  let ownerId: string;
  let tplId: string;

  beforeAll(async () => {
    const [u] = await h.admin<{ id: string }[]>`
      insert into users (email, name, password_hash, totp_secret_enc, kind, role, email_verified_at)
      values ('atendente@caixa.test', 'Atendente', 'x', '\\x00', 'customer', 'viewer', now()) returning id`;
    await h.admin`insert into tenant_members (tenant_id, user_id, role) values (${tenantId}, ${u?.id as string}, 'agent')`;
    const s = await h.app.get(SessionService).create(u?.id as string, {});
    agent = { id: u?.id as string, cookie: `bm_sid=${s.token}` };
    ownerId = (
      await h.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie: owner } })
    ).json().user.id;
    const [w] = await h.admin<
      { id: string }[]
    >`select id from whatsapp_accounts where tenant_id = ${tenantId}`;
    const t = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${tenantId}/templates`,
      headers: { cookie: owner },
      payload: {
        wabaId: w?.id,
        name: 'novidade',
        language: 'pt_BR',
        category: 'MARKETING',
        components: [
          { type: 'BODY', text: 'Oi! Temos novidades na loja.' },
          { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Não quero receber' }] },
        ],
      },
    });
    expect(t.statusCode, t.body).toBe(201);
    const [row] = await h.admin<{ meta: string }[]>`
      select meta_template_id as meta from message_templates where id = ${t.json().id}`;
    await sim.app.inject({
      method: 'POST',
      url: `/_sim/templates/${row?.meta}/review`,
      payload: { event: 'APPROVED' },
    });
    const sync = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${tenantId}/templates/sync`,
      headers: { cookie: owner },
      payload: {},
    });
    expect(sync.statusCode, sync.body).toBe(200);
    tplId = t.json().id;
  });

  it('lista com filtros, busca e janela de atendimento', async () => {
    const { conv } = await fresh('quero comprar', 'Zélia Quintana');
    const all = (await api('GET', '/conversations?filter=all')).json();
    const item = all.data.find((c: { id: string }) => c.id === conv.id);
    expect(item).toMatchObject({ profileName: 'Zélia Quintana', unreadCount: 1, status: 'open' });
    expect(new Date(item.windowEndsAt).getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);
    expect(item.phoneNumber.displayPhone).toBeTruthy();
    const q = (await api('GET', '/conversations?filter=all&q=quintana')).json();
    expect(q.data.map((c: { id: string }) => c.id)).toEqual([conv.id]);
    const un = (await api('GET', '/conversations?filter=unassigned')).json();
    expect(un.data.some((c: { id: string }) => c.id === conv.id)).toBe(true);
    expect(
      (await api('PUT', `/conversations/${conv.id}/assignee`, { userId: ownerId })).statusCode,
    ).toBe(200);
    const mine = (await api('GET', '/conversations?filter=mine')).json();
    expect(mine.data.map((c: { id: string }) => c.id)).toContain(conv.id);
    expect(mine.data[0].assignee.name).toBeTruthy();
    const summary = (await api('GET', '/summary')).json();
    expect(summary.unread).toBeGreaterThanOrEqual(1);
    expect(summary.mine).toBeGreaterThanOrEqual(1);
  });

  it('responde texto dentro da janela (com citação) e marca como lida', async () => {
    const { from, conv } = await fresh('tem tamanho M?');
    const [last] = await msgs(conv.id);
    const r = await api('POST', `/conversations/${conv.id}/messages`, {
      type: 'text',
      text: 'Tem sim!',
      replyTo: last?.id,
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ direction: 'out', status: 'accepted', body: 'Tem sim!' });
    const sent = [...sim.state.serviceMessages.values()].find((m) => m.wamid === r.json().wamid);
    expect(sent).toMatchObject({ to: from, type: 'text', replyTo: last?.wamid });
    const read = await api('POST', `/conversations/${conv.id}/read`);
    expect(read.statusCode).toBe(200);
    expect((await convOf(from)).unread_count).toBe(0);
    const page = (await api('GET', `/conversations/${conv.id}/messages`)).json();
    expect(page.data.map((m: { body: string }) => m.body)).toEqual(['tem tamanho M?', 'Tem sim!']);
  });

  it('contato só com BSUID: responde em recipient', async () => {
    const userId = `BR.only${newPhone()}`;
    await inbound({ userId, noPhone: true, text: 'oi' });
    const [c] = await convs({ user: userId });
    const r = await api('POST', `/conversations/${c?.id}/messages`, { type: 'text', text: 'Olá' });
    expect(r.statusCode, r.body).toBe(201);
    expect(sim.state.serviceMessages.get(r.json().wamid)?.to).toBe(userId);
  });

  it('janela fechada: 409 para texto; corrida com a Meta (131047) grava a falha', async () => {
    const { conv } = await fresh();
    await h.admin`update conversations set last_inbound_at = now() - interval '25 hours' where id = ${conv.id}`;
    const r = await api('POST', `/conversations/${conv.id}/messages`, { type: 'text', text: 'oi' });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe('window_closed');

    // o banco acha que a janela está aberta, mas a Meta não recebeu nada desse contato
    const from = newPhone();
    const [pn] = await h.admin<
      { id: string }[]
    >`select id from phone_numbers where meta_phone_number_id = ${IDS.pn}`;
    const [c2] = await h.admin<{ id: string }[]>`
      insert into conversations (tenant_id, phone_number_id, wa_phone, last_inbound_at)
      values (${tenantId}, ${pn?.id as string}, ${from}, now()) returning id`;
    const race = await api('POST', `/conversations/${c2?.id}/messages`, {
      type: 'text',
      text: 'oi',
    });
    expect(race.statusCode, race.body).toBe(201);
    expect(race.json()).toMatchObject({
      status: 'failed',
      errorCode: 131047,
      errorMessage: 'A janela de 24 h fechou: envie um modelo',
    });
    const after = (await api('GET', '/conversations?filter=all')).json();
    const item = after.data.find((c: { id: string }) => c.id === c2?.id);
    expect(new Date(item.windowEndsAt).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it('envia imagem por multipart: sobe a mídia e manda pelo id', async () => {
    const { conv } = await fresh();
    const boundary = '----caixa';
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\nSegue a foto\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="foto.png"\r\nContent-Type: image/png\r\n\r\n`,
      ),
      Buffer.from('PNGDATA'),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${tenantId}/inbox/conversations/${conv.id}/messages`,
      headers: { cookie: owner, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ type: 'image', body: 'Segue a foto', status: 'accepted' });
    expect(r.json().media).toMatchObject({ status: 'stored', mime: 'image/png' });
    const sent = sim.state.serviceMessages.get(r.json().wamid);
    const id = (sent?.content as { id?: string } | undefined)?.id as string;
    expect(sim.state.media.get(id)?.data.toString()).toBe('PNGDATA');
    const file = await h.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${tenantId}/inbox/media/${r.json().media.id}`,
      headers: { cookie: owner },
    });
    expect(file.rawPayload.toString()).toBe('PNGDATA');
  });

  it('tipo de arquivo não aceito: 422', async () => {
    const { conv } = await fresh();
    const boundary = '----caixa2';
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${tenantId}/inbox/conversations/${conv.id}/messages`,
      headers: { cookie: owner, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.exe"\r\nContent-Type: application/x-msdownload\r\n\r\nMZ\r\n--${boundary}--\r\n`,
      ),
    });
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe('media_type_not_allowed');
  });

  it('modelo fora da janela cobra a carteira; contato que saiu não recebe modelo de marketing', async () => {
    const [plan] = await h.admin<{ id: string }[]>`
      insert into plans (code, name, message_price_millis) values ('caixa', 'Caixa', 50) returning id`;
    await h.admin`insert into subscriptions (tenant_id, plan_id, status) values (${tenantId}, ${plan?.id as string}, 'active')
                  on conflict (tenant_id) do update set plan_id = excluded.plan_id, status = 'active'`;
    await h.admin`insert into wallet_ledger (tenant_id, kind, amount_millis) values (${tenantId}, 'topup', 1000)`;
    const balance = async () =>
      Number(
        (
          await h.admin<{ s: string }[]>`
          select coalesce(sum(amount_millis), 0)::text as s from wallet_ledger where tenant_id = ${tenantId}`
        )[0]?.s,
      );
    const start = await balance();
    const { conv } = await fresh();
    await h.admin`update conversations set last_inbound_at = now() - interval '3 days' where id = ${conv.id}`;
    const r = await api('POST', `/conversations/${conv.id}/messages`, {
      type: 'template',
      templateId: tplId,
      variables: {},
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ type: 'template', status: 'accepted' });
    expect(r.json().body).toContain('Temos novidades');
    expect(await balance()).toBe(start - 50);
    // texto livre continua grátis
    const { conv: c2 } = await fresh();
    await api('POST', `/conversations/${c2.id}/messages`, { type: 'text', text: 'grátis' });
    expect(await balance()).toBe(start - 50);

    const out = await fresh('sair');
    const denied = await api('POST', `/conversations/${out.conv.id}/messages`, {
      type: 'template',
      templateId: tplId,
      variables: {},
    });
    expect(denied.statusCode).toBe(409);
    expect(denied.json().code).toBe('contact_suppressed');
    expect(await balance()).toBe(start - 50);
    await h.admin`delete from subscriptions where tenant_id = ${tenantId}`;
  });

  it('atendente pega a conversa para si, mas não atribui a outra pessoa; leitor não responde', async () => {
    const { conv } = await fresh();
    const self = await api(
      'PUT',
      `/conversations/${conv.id}/assignee`,
      { userId: agent.id },
      agent.cookie,
    );
    expect(self.statusCode, self.body).toBe(200);
    const other = await api(
      'PUT',
      `/conversations/${conv.id}/assignee`,
      { userId: ownerId },
      agent.cookie,
    );
    expect(other.statusCode).toBe(403);
    const reply = await api(
      'POST',
      `/conversations/${conv.id}/messages`,
      { type: 'text', text: 'oi' },
      agent.cookie,
    );
    expect(reply.statusCode, reply.body).toBe(201);
    const stranger = await api('PUT', `/conversations/${conv.id}/assignee`, {
      userId: '00000000-0000-4000-8000-000000000000',
    });
    expect(stranger.statusCode).toBe(422);
    const audits =
      await h.admin`select 1 from audit_logs where action = 'conversation.assign' and entity_id = ${conv.id}`;
    expect(audits).toHaveLength(1);
  });

  it('fechar e reabrir; nota interna não sai para a Meta', async () => {
    const { conv } = await fresh();
    expect((await api('POST', `/conversations/${conv.id}/close`)).statusCode).toBe(200);
    const closed = (await api('GET', '/conversations?filter=closed')).json();
    expect(closed.data.map((c: { id: string }) => c.id)).toContain(conv.id);
    expect((await api('POST', `/conversations/${conv.id}/reopen`)).statusCode).toBe(200);
    const before = sim.state.serviceMessages.size;
    const n = await api('POST', `/conversations/${conv.id}/notes`, { text: 'Cliente VIP' });
    expect(n.statusCode, n.body).toBe(201);
    expect(n.json()).toMatchObject({ direction: 'note', type: 'note', body: 'Cliente VIP' });
    expect(sim.state.serviceMessages.size).toBe(before);
  });

  it('respostas rápidas: cria, lista, atalho repetido 409, atendente não cria', async () => {
    const c = await api('POST', '/quick-replies', {
      shortcut: 'pix',
      body: 'Nossa chave Pix é loja@pix',
    });
    expect(c.statusCode, c.body).toBe(201);
    const dup = await api('POST', '/quick-replies', { shortcut: 'pix', body: 'outra' });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().code).toBe('shortcut_taken');
    expect(
      (await api('POST', '/quick-replies', { shortcut: 'x', body: 'y' }, agent.cookie)).statusCode,
    ).toBe(403);
    const list = (await api('GET', '/quick-replies', undefined, agent.cookie)).json();
    expect(list.data.map((q: { shortcut: string }) => q.shortcut)).toContain('pix');
    const u = await api('PUT', `/quick-replies/${c.json().id}`, {
      shortcut: 'pix',
      body: 'Chave: loja@pix',
    });
    expect(u.statusCode, u.body).toBe(200);
    expect((await api('DELETE', `/quick-replies/${c.json().id}`)).statusCode).toBe(200);
  });

  it('tempo real: o stream recebe o evento de uma mensagem nova', async () => {
    const base = (await h.app.getUrl()).replace('[::1]', '127.0.0.1');
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/v1/tenants/${tenantId}/inbox/stream`, {
      headers: { cookie: owner },
      signal: ctrl.signal,
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const got = (async () => {
      let text = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return text;
        text += Buffer.from(value).toString();
        if (text.includes('event: conversation')) return text;
      }
    })();
    await new Promise((r) => setTimeout(r, 200));
    const from = newPhone();
    await inbound({ from, text: 'tempo real' });
    const conv = await convOf(from);
    const text = await Promise.race([
      got,
      new Promise<string>((_, rej) => setTimeout(() => rej(new Error('sem evento em 3 s')), 3000)),
    ]);
    ctrl.abort();
    expect(text).toContain(conv.id);
  });

  // ------------------------------------------------------------ revisão final do F2
  const b64 = (t: string) => Buffer.from(t).toString('base64');
  const balance = async () =>
    Number(
      (
        await h.admin<{ s: string }[]>`
        select coalesce(sum(amount_millis), 0)::text as s from wallet_ledger where tenant_id = ${tenantId}`
      )[0]?.s,
    );
  const withPlan = async () => {
    const [plan] = await h.admin<{ id: string }[]>`
      insert into plans (code, name, message_price_millis) values (${`rev${seq++}`}, 'Rev', 50) returning id`;
    await h.admin`insert into subscriptions (tenant_id, plan_id, status) values (${tenantId}, ${plan?.id as string}, 'active')
                  on conflict (tenant_id) do update set plan_id = excluded.plan_id, status = 'active'`;
    await h.admin`insert into wallet_ledger (tenant_id, kind, amount_millis) values (${tenantId}, 'topup', 1000)`;
  };
  const sendTemplate = async () => {
    const { conv } = await fresh();
    await h.admin`update conversations set last_inbound_at = now() - interval '3 days' where id = ${conv.id}`;
    return api('POST', `/conversations/${conv.id}/messages`, {
      type: 'template',
      templateId: tplId,
      variables: {},
    });
  };

  it('arquivo recebido de tipo arriscado sai como anexo; imagem continua inline; sempre em sandbox', async () => {
    const from = newPhone();
    await inbound({
      from,
      type: 'document',
      media: { mime: 'text/html', data: b64('<h1>oi</h1>'), filename: 'pagina".html' },
    });
    await inbound({ from, type: 'image', media: { mime: 'image/png', data: b64('png') } });
    await h.app.get(MediaWorker).drainOnce();
    const [doc, img] = await msgs((await convOf(from)).id);
    const html = await api('GET', `/media/${doc?.media_id}`);
    expect(html.statusCode, html.body).toBe(200);
    expect(html.headers['content-type']).toBe('application/octet-stream');
    expect(String(html.headers['content-disposition'])).toMatch(/^attachment;/);
    expect(String(html.headers['content-disposition'])).not.toContain('".html"');
    expect(String(html.headers['content-security-policy'])).toContain('sandbox');
    const png = await api('GET', `/media/${img?.media_id}`);
    expect(png.headers['content-type']).toBe('image/png');
    expect(String(png.headers['content-disposition'])).toMatch(/^inline;/);
    expect(String(png.headers['content-security-policy'])).toContain('sandbox');
  });

  it('modelo aceito e depois recusado pela Meta (failed): estorna uma vez, ligado à mensagem', async () => {
    await withPlan();
    const start = await balance();
    const r = await sendTemplate();
    expect(r.json()).toMatchObject({ status: 'accepted' });
    expect(await balance()).toBe(start - 50);
    for (let i = 0; i < 2; i++) {
      await sim.app.inject({
        method: 'POST',
        url: `/_sim/messages/${r.json().wamid}/status`,
        payload: { status: 'failed', errorCode: 131026, url: webhookUrl },
      });
      await h.app.get(WebhookProcessor).drain();
    }
    expect(await balance()).toBe(start);
    const kinds = await h.admin<{ kind: string }[]>`
      select kind from wallet_ledger where inbox_message_id = ${r.json().id} order by created_at, kind desc`;
    expect(kinds.map((k) => k.kind)).toEqual(['debit', 'adjust']);
  });

  it('modelo sem resposta da Meta (timeout): fica incerto, com aviso, e não cobra', async () => {
    await withPlan();
    const start = await balance();
    await sim.app.inject({
      method: 'POST',
      url: '/_sim/errors',
      payload: { method: 'POST', pathIncludes: '/messages', delayMs: 2500 },
    });
    const r = await sendTemplate();
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().status).toBe('uncertain');
    expect(r.json().errorMessage).toMatch(/pode ter saído/);
    expect(await balance()).toBe(start);
  });

  it('mensagem presa em "enviando" (processo caiu): vira incerta e estorna', async () => {
    await withPlan();
    const start = await balance();
    const { conv } = await fresh();
    const [m] = await h.admin<{ id: string }[]>`
      insert into inbox_messages (tenant_id, conversation_id, direction, type, body, status, created_at)
      values (${tenantId}, ${conv.id}, 'out', 'template', 'x', 'sending', now() - interval '20 minutes')
      returning id`;
    await h.admin`insert into wallet_ledger (tenant_id, kind, amount_millis, inbox_message_id)
                  values (${tenantId}, 'debit', -50, ${m?.id as string})`;
    const inbox = h.app.get(InboxService);
    expect(await inbox.sweepStale()).toBe(1);
    expect(await inbox.sweepStale()).toBe(0);
    const [after] = await h.admin<{ status: string }[]>`
      select status from inbox_messages where id = ${m?.id as string}`;
    expect(after?.status).toBe('uncertain');
    expect(await balance()).toBe(start);
  });

  it('mídia que a Meta não tem mais: indisponível na hora, sem esperar 7 dias', async () => {
    const from = newPhone();
    await inbound({ from, type: 'image', media: { mime: 'image/png', data: b64('sumiu') } });
    const [m] = await msgs((await convOf(from)).id);
    const [im] = await h.admin<{ meta: string }[]>`
      select meta_media_id as meta from inbox_media where id = ${m?.media_id as string}`;
    sim.state.media.delete(im?.meta as string);
    await h.app.get(MediaWorker).drainOnce();
    const [after] = await h.admin<{ status: string }[]>`
      select status from inbox_media where id = ${m?.media_id as string}`;
    expect(after?.status).toBe('failed');
    expect(
      await h.admin`select 1 from media_download_queue where media_id = ${m?.media_id as string}`,
    ).toHaveLength(0);
  });

  it('disco quase cheio: não baixa a mídia e adia', async () => {
    const from = newPhone();
    await inbound({ from, type: 'image', media: { mime: 'image/png', data: b64('cheio') } });
    const [m] = await msgs((await convOf(from)).id);
    const worker = h.app.get(MediaWorker);
    const before = worker.minFreeBytes;
    worker.minFreeBytes = Number.MAX_SAFE_INTEGER;
    try {
      await worker.drainOnce();
    } finally {
      worker.minFreeBytes = before;
    }
    const [im] = await h.admin<{ status: string; error: string | null }[]>`
      select status, error from inbox_media where id = ${m?.media_id as string}`;
    expect(im?.status).toBe('pending');
    expect(im?.error).toMatch(/espaço/);
    const [q] = await h.admin<{ later: boolean }[]>`
      select next_at > now() as later from media_download_queue where media_id = ${m?.media_id as string}`;
    expect(q?.later).toBe(true);
  });

  it('upload demorado para a Meta usa um timeout próprio, maior que o das chamadas comuns', async () => {
    const { conv } = await fresh();
    await sim.app.inject({
      method: 'POST',
      url: '/_sim/errors',
      payload: { method: 'POST', pathIncludes: '/media', delayMs: 2500 },
    });
    const boundary = '----lento';
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${tenantId}/inbox/conversations/${conv.id}/messages`,
      headers: { cookie: owner, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="f.png"\r\nContent-Type: image/png\r\n\r\n` +
          `PNG\r\n--${boundary}--\r\n`,
      ),
    });
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json().status).toBe('accepted');
  });

  it('paginação das mensagens não pula as que chegaram no mesmo instante', async () => {
    const { conv } = await fresh();
    await h.admin`
      insert into inbox_messages (tenant_id, conversation_id, direction, type, body, status, created_at)
      select ${tenantId}, ${conv.id}, 'in', 'text', 'm' || g, 'received', '2026-01-01 12:00:00.123456+00'
        from generate_series(1, 60) g`;
    const seen = new Set<string>();
    let next: string | null = null;
    do {
      const page: { data: { id: string }[]; next: string | null } = (
        await api(
          'GET',
          `/conversations/${conv.id}/messages${next ? `?before=${encodeURIComponent(next)}` : ''}`,
        )
      ).json();
      for (const m of page.data) seen.add(m.id);
      next = page.next;
    } while (next);
    expect(seen.size).toBe(61);
  });

  it('paginação das conversas não pula as que mudaram no mesmo instante', async () => {
    const [pn] = await h.admin<{ id: string }[]>`
      select id from phone_numbers where meta_phone_number_id = ${IDS.pn}`;
    const ids = await h.admin<{ id: string }[]>`
      insert into conversations (tenant_id, phone_number_id, wa_phone, last_message_at)
      select ${tenantId}, ${pn?.id as string}, '5599' || lpad(g::text, 9, '0'), '2000-01-01 00:00:00.500001+00'
        from generate_series(1, 35) g
      returning id`;
    const seen = new Set<string>();
    let next: string | null = null;
    do {
      const page: { data: { id: string }[]; next: string | null } = (
        await api(
          'GET',
          `/conversations?filter=all${next ? `&before=${encodeURIComponent(next)}` : ''}`,
        )
      ).json();
      for (const c of page.data) seen.add(c.id);
      next = page.next;
    } while (next);
    for (const { id } of ids) expect(seen.has(id)).toBe(true);
  });
});

describe('desligamento', () => {
  it('stream aberto não segura o desligamento da API', async () => {
    const h2 = await createHarness({ metaBaseUrl: 'http://127.0.0.1:9' });
    await h2.app.listen(0, '127.0.0.1');
    const cookie = await h2.login(await h2.createUser('owner'));
    const t = await h2.app.inject({
      method: 'POST',
      url: '/api/v1/tenants',
      headers: { cookie },
      payload: { name: 'Desliga' },
    });
    const base = (await h2.app.getUrl()).replace('[::1]', '127.0.0.1');
    const ctrl = new AbortController();
    const res = await fetch(`${base}/api/v1/tenants/${t.json().id}/inbox/stream`, {
      headers: { cookie },
      signal: ctrl.signal,
    });
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    await reader.read();
    const result = await Promise.race([
      h2.close().then(() => 'fechou'),
      new Promise((r) => setTimeout(() => r('travou'), 4000)),
    ]);
    ctrl.abort();
    expect(result).toBe('fechou');
  }, 15_000);
});
