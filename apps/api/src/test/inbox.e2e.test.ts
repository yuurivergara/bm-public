import { createMetaSim, type MetaSim } from '@bm/meta-sim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
