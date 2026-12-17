import { createHash } from 'node:crypto';
import { GraphHttp, MetaApiError, MetaClient, verifyMetaSignature } from '@bm/meta-client';
import Fastify from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMetaSim, type MetaSim } from './sim';

const SECRET = 'segredo-do-app-sim';
const VERSION = 'v99.0';
let sim: MetaSim;
let base: string;
let token: string;

const http = (appSecret = SECRET) =>
  new GraphHttp({ baseUrl: base, graphVersion: VERSION, appSecret, timeoutMs: 2000 });

beforeAll(async () => {
  sim = createMetaSim({ appSecret: SECRET, graphVersion: VERSION });
  base = await sim.app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => {
  await sim.app.close();
});
beforeEach(() => {
  sim.state.reset();
  ({ token } = sim.state.addFixture(
    {
      business: { id: 'BIZ1', name: 'Loja', verification_status: 'verified' },
      wabas: [
        {
          id: 'WABA1',
          name: 'Loja WABA',
          currency: 'BRL',
          phone_numbers: [
            { id: 'PN1', display_phone_number: '+55 11 90000-0001', quality_rating: 'GREEN' },
          ],
        },
      ],
    },
    sim.appId,
  ));
});

describe('meta-sim — Graph API', () => {
  it('lê objetos filtrando por fields', async () => {
    const res = await http().request(token, 'GET', '/WABA1', {
      query: { fields: 'name,currency' },
    });
    expect(res.data).toEqual({ id: 'WABA1', name: 'Loja WABA', currency: 'BRL' });
  });

  it('lista números da WABA', async () => {
    const res = await http().request<{ data: { id: string }[] }>(
      token,
      'GET',
      '/WABA1/phone_numbers',
    );
    expect(res.data.data.map((p) => p.id)).toEqual(['PN1']);
  });

  it('assina e lista subscribed_apps', async () => {
    await http().request(token, 'POST', '/WABA1/subscribed_apps');
    const res = await http().request<{ data: unknown[] }>(token, 'GET', '/WABA1/subscribed_apps');
    expect(res.data.data).toHaveLength(1);
  });

  it('desvio da URL de webhook por WABA: grava, lista e remove sem corpo', async () => {
    await http().request(token, 'POST', '/WABA1/subscribed_apps', {
      body: { override_callback_uri: 'https://painel.test/webhooks/meta', verify_token: 'tok' },
    });
    type Sub = { data: { override_callback_uri?: string }[] };
    const set = await http().request<Sub>(token, 'GET', '/WABA1/subscribed_apps');
    expect(set.data.data[0]?.override_callback_uri).toBe('https://painel.test/webhooks/meta');
    expect(JSON.stringify(sim.state.requests)).not.toContain('"tok"');

    const bad = (await http()
      .request(token, 'POST', '/WABA1/subscribed_apps', {
        body: { override_callback_uri: 'http://inseguro.test', verify_token: 'tok' },
      })
      .catch((e) => e)) as MetaApiError;
    expect(bad.code).toBe(100);

    await http().request(token, 'POST', '/WABA1/subscribed_apps');
    const cleared = await http().request<Sub>(token, 'GET', '/WABA1/subscribed_apps');
    expect(cleared.data.data[0]?.override_callback_uri).toBeUndefined();
  });

  it('exige appsecret_proof válido (code 100) e token válido (code 190)', async () => {
    const e1 = (await http('outro')
      .request(token, 'GET', '/WABA1')
      .catch((e) => e)) as MetaApiError;
    expect(e1).toBeInstanceOf(MetaApiError);
    expect(e1.code).toBe(100);
    const e2 = (await http()
      .request('desconhecido', 'GET', '/WABA1')
      .catch((e) => e)) as MetaApiError;
    expect(e2.code).toBe(190);
  });

  it('nega objeto fora do alcance do token', async () => {
    const other = sim.state.addFixture(
      { business: { id: 'BIZ2' }, wabas: [{ id: 'WABA2' }] },
      sim.appId,
    );
    const e = (await http()
      .request(token, 'GET', '/WABA2')
      .catch((x) => x)) as MetaApiError;
    expect(e.code).toBe(100);
    expect((await http().request(other.token, 'GET', '/WABA2')).data).toMatchObject({
      id: 'WABA2',
    });
  });

  it('aplica erro injetado uma vez', async () => {
    sim.state.errors.push({
      pathIncludes: '/phone_numbers',
      status: 400,
      error: { message: 'Rate limit', code: 80008 },
    });
    const e = (await http()
      .request(token, 'GET', '/WABA1/phone_numbers')
      .catch((x) => x)) as MetaApiError;
    expect(e.code).toBe(80008);
    await expect(http().request(token, 'GET', '/WABA1/phone_numbers')).resolves.toBeTruthy();
  });

  it('rejeita versão diferente da configurada', async () => {
    const wrong = new GraphHttp({ baseUrl: base, graphVersion: 'v1.0', appSecret: SECRET });
    const e = (await wrong.request(token, 'GET', '/WABA1').catch((x) => x)) as MetaApiError;
    expect(e).toBeInstanceOf(MetaApiError);
  });

  it('nunca grava o appsecret_proof no log de requisições', async () => {
    await http().request(token, 'GET', '/WABA1');
    expect(JSON.stringify(sim.state.requests)).not.toContain('appsecret_proof":"');
  });
});

describe('meta-sim — operação', () => {
  it('expõe /healthz sem exigir versão nem token', async () => {
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
  });
});

describe('meta-sim — webhooks', () => {
  it('emite webhook assinado com o app secret sobre o corpo bruto', async () => {
    const receiver = Fastify();
    let valid: boolean | undefined;
    let received: unknown;
    receiver.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) =>
      done(null, body),
    );
    receiver.post('/hook', async (req) => {
      const raw = req.body as Buffer;
      valid = verifyMetaSignature(raw, req.headers['x-hub-signature-256'] as string, SECRET);
      received = JSON.parse(raw.toString());
      return 'ok';
    });
    const url = await receiver.listen({ host: '127.0.0.1', port: 0 });
    try {
      const r = await sim.emitWebhook(`${url}/hook`, {
        entryId: 'WABA1',
        field: 'account_update',
        value: { event: 'X' },
      });
      expect(r.statuses).toEqual([200]);
      expect(valid).toBe(true);
      expect(received).toMatchObject({
        object: 'whatsapp_business_account',
        entry: [{ id: 'WABA1', changes: [{ field: 'account_update', value: { event: 'X' } }] }],
      });
    } finally {
      await receiver.close();
    }
  });
});

describe('Embedded Signup (troca do código)', () => {
  async function signup() {
    const res = await sim.app.inject({
      method: 'POST',
      url: '/_sim/embedded-signup',
      payload: {
        business: { id: 'BIZ9', name: 'Cliente ES' },
        wabas: [
          { id: 'WABA9', phone_numbers: [{ id: 'PN9', code_verification_status: 'VERIFIED' }] },
        ],
      },
    });
    return res.json() as { code: string; token: string };
  }

  it('troca o código pelo token uma única vez', async () => {
    const { code, token: esToken } = await signup();
    const res = await http().request<{ access_token: string }>(null, 'GET', '/oauth/access_token', {
      query: { client_id: sim.appId, client_secret: SECRET, code },
    });
    expect(res.data.access_token).toBe(esToken);
    await expect(
      http().request(null, 'GET', '/oauth/access_token', {
        query: { client_id: sim.appId, client_secret: SECRET, code },
      }),
    ).rejects.toBeInstanceOf(MetaApiError);
    // o token alcança a WABA do cliente
    const waba = await http().request<{ id: string }>(esToken, 'GET', '/WABA9');
    expect(waba.data.id).toBe('WABA9');
  });

  it('recusa client_secret errado', async () => {
    const { code } = await signup();
    await expect(
      http().request(null, 'GET', '/oauth/access_token', {
        query: { client_id: sim.appId, client_secret: 'errado', code },
      }),
    ).rejects.toMatchObject({ code: 1 });
  });
});

describe('meta-sim — atendimento (F2, docs/10 §15)', () => {
  const received: unknown[] = [];
  let hookUrl: string;
  const hook = Fastify();
  hook.post('/hook', async (req) => {
    received.push(req.body);
    return { ok: true };
  });
  beforeAll(async () => {
    hookUrl = `${await hook.listen({ host: '127.0.0.1', port: 0 })}/hook`;
  });
  afterAll(async () => {
    await hook.close();
  });
  beforeEach(() => {
    received.length = 0;
    const pn = sim.state.objects.get('PN1');
    if (pn) pn.data.status = 'CONNECTED';
  });
  const api = () =>
    new MetaClient({ baseUrl: base, graphVersion: VERSION, appSecret: SECRET }).withToken(token);
  const inbound = async (body: Record<string, unknown>) => {
    const r = await fetch(`${base}/_sim/inbound`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phoneId: 'PN1', url: hookUrl, ...body }),
    });
    return (await r.json()) as { wamid: string };
  };

  it('texto fora da janela de 24 h → 131047; depois de o usuário escrever, envia', async () => {
    const err = await api()
      .sendMessage('PN1', { to: '5511988887777', type: 'text', text: 'Oi' })
      .catch((e) => e);
    expect(err).toBeInstanceOf(MetaApiError);
    expect((err as MetaApiError).code).toBe(131047);

    const { wamid } = await inbound({ from: '5511988887777', text: 'Olá' });
    expect(wamid).toMatch(/^wamid\./);
    const r = await api().sendMessage('PN1', {
      to: '5511988887777',
      type: 'text',
      text: 'Oi',
      replyTo: wamid,
    });
    expect(r.wamid).toMatch(/^wamid\./);
    await api().markRead('PN1', wamid);
  });

  it('mídia: sobe, consulta e baixa os mesmos bytes; download exige token', async () => {
    const data = Buffer.from('imagem-de-teste');
    const { id } = await api().uploadMedia('PN1', { data, mime: 'image/png', filename: 'a.png' });
    const info = await api().getMedia(id);
    expect(info).toMatchObject({ mimeType: 'image/png', fileSize: data.length });
    expect(info.sha256).toBe(createHash('sha256').update(data).digest('hex'));
    expect((await api().downloadMedia(info.url, 1000)).equals(data)).toBe(true);
    expect((await fetch(info.url)).status).toBe(401);
  });

  it('entrada só com BSUID (sem telefone) e com imagem', async () => {
    await inbound({
      userId: 'BR.777',
      noPhone: true,
      type: 'image',
      media: { mime: 'image/jpeg', data: Buffer.from('jpg').toString('base64') },
      caption: 'olha',
    });
    const value = (received[0] as { entry: { changes: { value: Record<string, unknown> }[] }[] })
      .entry[0]?.changes[0]?.value as {
      contacts: Record<string, unknown>[];
      messages: Record<string, unknown>[];
    };
    const m = value.messages[0] as Record<string, unknown>;
    expect(m.from).toBeUndefined();
    expect(m.from_user_id).toBe('BR.777');
    expect(value.contacts[0]?.wa_id).toBeUndefined();
    const img = m.image as { id: string; caption: string; mime_type: string };
    expect(img).toMatchObject({ caption: 'olha', mime_type: 'image/jpeg' });
    expect((await api().downloadMedia((await api().getMedia(img.id)).url, 100)).toString()).toBe(
      'jpg',
    );
    // responder ao BSUID dentro da janela
    const r = await api().sendMessage('PN1', { recipient: 'BR.777', type: 'text', text: 'Oi' });
    expect(r.wamid).toMatch(/^wamid\./);
  });
});
