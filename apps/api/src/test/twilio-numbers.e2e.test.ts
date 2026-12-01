import { createMetaSim, type MetaSim } from '@bm/meta-sim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { twilioSignature } from '../numbers/twilio';
import { createHarness, type Harness, META_APP_SECRET, META_GRAPH_VERSION } from './harness';
import { createTwilioFake, type TwilioFake } from './twilio-fake';

/**
 * Números da Twilio (decisão de 01/12: o número é sempre do operador): busca e compra por API,
 * importação de número já comprado, código por ligação atendido pela plataforma e cancelamento.
 */
const PUBLIC = 'https://painel.exemplo.test';
const BUNDLE = `BU${'a'.repeat(32)}`;
let sim: MetaSim;
let tw: TwilioFake & { url: string };
let h: Harness;
let owner: string;
let providerId: string;

const api = (method: 'GET' | 'POST', url: string, payload?: unknown) =>
  h.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { cookie: owner },
    payload: payload as object,
  });

/** Simula a Twilio chamando o webhook de voz, com a assinatura correta (ou outra). */
function twilioCall(path: string, params: Record<string, string>, signature?: string) {
  const full = { AccountSid: tw.accountSid, ...params };
  return h.app.inject({
    method: 'POST',
    url: path,
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      'x-twilio-signature': signature ?? twilioSignature(tw.authToken, `${PUBLIC}${path}`, full),
    },
    payload: new URLSearchParams(full).toString(),
  });
}

let seq = 0;
async function tenantWithWaba() {
  seq++;
  const n = String(seq).padStart(4, '0');
  const ids = { biz: `50691431${n}001`, waba: `10229013${n}002` };
  const { token } = sim.state.addFixture(
    {
      business: { id: ids.biz, name: `Loja ${seq}` },
      wabas: [{ id: ids.waba, phone_numbers: [] }],
    },
    sim.appId,
  );
  const tenantId = (await api('POST', '/tenants', { name: `Cliente T${seq}` })).json().id as string;
  const c = await api('POST', `/tenants/${tenantId}/assets/partner-share`, {
    businessId: ids.biz,
    wabaId: ids.waba,
    accessToken: token,
  });
  expect(c.statusCode).toBe(201);
  return { tenantId, wabaId: c.json().portfolios[0].wabas[0].id as string };
}

beforeAll(async () => {
  sim = createMetaSim({ appSecret: META_APP_SECRET, graphVersion: META_GRAPH_VERSION });
  const simUrl = await sim.app.listen({ host: '127.0.0.1', port: 0 });
  tw = await createTwilioFake();
  h = await createHarness({
    metaBaseUrl: simUrl,
    env: {
      PUBLIC_BASE_URL: PUBLIC,
      TWILIO_ACCOUNT_SID: tw.accountSid,
      TWILIO_AUTH_TOKEN: tw.authToken,
      TWILIO_API_BASE_URL: tw.url,
      TWILIO_BUNDLE_SID: BUNDLE,
    },
  });
  owner = await h.login(await h.createUser('owner'));
  const p = await api('POST', '/number-providers', { name: 'Twilio', apiKind: 'twilio' });
  expect(p.statusCode).toBe(201);
  providerId = p.json().id;
});
afterAll(async () => {
  await h?.close();
  await sim?.app.close();
  await tw?.app.close();
});

describe('estoque pela Twilio', () => {
  it('busca por DDD só devolve números daquele DDD com voz', async () => {
    tw.available = [
      { phone_number: '+551130001111', locality: 'São Paulo' },
      { phone_number: '+552130002222', locality: 'Rio de Janeiro' },
      { phone_number: '+551130003333', voice: false },
    ];
    const r = await api('GET', `/number-providers/${providerId}/available?areaCode=11`);
    expect(r.statusCode).toBe(200);
    expect(r.json().data.map((n: { phoneNumber: string }) => n.phoneNumber)).toEqual([
      '+551130001111',
    ]);
  });

  it('compra com o pacote regulatório e o webhook de voz já apontado', async () => {
    const r = await api('POST', `/number-providers/${providerId}/purchase`, {
      phone: '+551130001111',
      monthlyCostBrl: 22,
    });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ phoneE164: '+551130001111', status: 'available' });
    expect(r.json().providerRef).toMatch(/^PN[0-9a-f]{32}$/);
    const buy = tw.requests.find(
      (q) => q.method === 'POST' && q.path.endsWith('/IncomingPhoneNumbers.json'),
    );
    expect(buy?.form).toMatchObject({
      PhoneNumber: '+551130001111',
      VoiceUrl: `${PUBLIC}/webhooks/twilio/voice`,
      VoiceMethod: 'POST',
      BundleSid: BUNDLE,
    });
    // comprar de novo o mesmo número: recusado antes de gastar na Twilio
    const again = await api('POST', `/number-providers/${providerId}/purchase`, {
      phone: '+551130001111',
      monthlyCostBrl: 22,
    });
    expect(again.statusCode).toBe(409);
  });

  it('erro da Twilio chega ao painel com a mensagem dela', async () => {
    tw.available.push({ phone_number: '+551130004444' });
    tw.requireBundle = true;
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/v1/number-providers/${providerId}/purchase`,
      headers: { cookie: owner },
      payload: { phone: '+559930000000', monthlyCostBrl: 22 },
    });
    expect(r.statusCode).toBe(422);
    expect(r.json()).toMatchObject({ code: 'twilio_error' });
    expect(r.json().message).toContain('not available');
  });

  it('importa número já comprado no console e reaponta o webhook; recusa número de fora da conta', async () => {
    tw.owned.set(`PN${'b'.repeat(32)}`, {
      sid: `PN${'b'.repeat(32)}`,
      phone_number: '+551130005555',
      voice_url: 'https://antigo.test/voice',
    });
    const r = await api('POST', '/number-inventory', {
      providerId,
      phone: '+551130005555',
      monthlyCostBrl: 22,
    });
    expect(r.statusCode).toBe(201);
    expect(r.json().providerRef).toBe(`PN${'b'.repeat(32)}`);
    expect(tw.owned.get(`PN${'b'.repeat(32)}`)?.voice_url).toBe(`${PUBLIC}/webhooks/twilio/voice`);

    const r2 = await api('POST', '/number-inventory', {
      providerId,
      phone: '+551130009999',
      monthlyCostBrl: 22,
    });
    expect(r2.statusCode).toBe(422);
    expect(r2.json().code).toBe('twilio_number_not_owned');
  });
});

describe('código por ligação atendido pela plataforma', () => {
  let tenantId: string;
  let phoneId: string;
  let metaPhoneId: string;

  it('pedir código num número da Twilio força ligação e abre a espera', async () => {
    const A = await tenantWithWaba();
    tenantId = A.tenantId;
    const inv = (await api('GET', '/number-inventory?status=available'))
      .json()
      .data.find((n: { phoneE164: string }) => n.phoneE164 === '+551130001111');
    const a = await api('POST', `/tenants/${tenantId}/number/assign`, {
      wabaId: A.wabaId,
      inventoryId: inv.id,
      verifiedName: 'Loja Twilio',
    });
    expect(a.statusCode).toBe(200);
    phoneId = a.json().phoneNumber.id;
    metaPhoneId = a.json().phoneNumber.metaPhoneNumberId;

    const r = await api(
      'POST',
      `/tenants/${tenantId}/phone-numbers/${phoneId}/verification/request`,
      {
        method: 'SMS',
        language: 'pt_BR',
      },
    );
    expect(r.statusCode).toBe(200);
    expect(r.json().assignment.providerKind).toBe('twilio');
    expect(r.json().codeRequest).toMatchObject({ status: 'waiting' });
    const req = sim.state.requests.find((q) => q.path === `/${metaPhoneId}/request_code`);
    expect(JSON.stringify(req)).toContain('VOICE');
  });

  it('recusa webhook sem assinatura válida', async () => {
    const r = await twilioCall(
      '/webhooks/twilio/voice',
      { CallSid: 'CA1', To: '+551130001111' },
      'x',
    );
    expect(r.statusCode).toBe(403);
  });

  it('ligação para número sem código em espera é rejeitada', async () => {
    const r = await twilioCall('/webhooks/twilio/voice', {
      CallSid: `CA${'0'.repeat(32)}`,
      To: '+551130005555',
      From: '+15550001111',
    });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toContain('xml');
    expect(r.body).toContain('<Reject/>');
  });

  it('atende, ouve o código, confirma e ativa o número na Meta', async () => {
    const callSid = `CA${'1'.repeat(32)}`;
    const answer = await twilioCall('/webhooks/twilio/voice', {
      CallSid: callSid,
      To: '+551130001111',
      From: '+15550001111',
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.body).toContain('<Gather input="speech" language="pt-BR"');
    const action = /action="([^"]+)"/.exec(answer.body)?.[1]?.replace(/&amp;/g, '&') ?? '';
    expect(action.startsWith(`${PUBLIC}/webhooks/twilio/voice/code?r=`)).toBe(true);
    const path = action.slice(PUBLIC.length);

    // primeira tentativa sem código: ouve de novo
    const miss = await twilioCall(path, { CallSid: callSid, SpeechResult: 'olá' });
    expect(miss.body).toContain('<Gather');

    const code = sim.state.verificationCodes.get(metaPhoneId) ?? '';
    expect(code).toMatch(/^\d{6}$/);
    const spoken = `Seu código do WhatsApp é ${code.slice(0, 3).split('').join(' ')}, ${code.slice(3).split('').join(' ')}`;
    const done = await twilioCall(path, { CallSid: callSid, SpeechResult: spoken });
    expect(done.body).toContain('<Hangup/>');

    const view = (await api('GET', `/tenants/${tenantId}/number`)).json();
    expect(view.phoneNumber.registrationStatus).toBe('registered');
    expect(view.codeRequest).toMatchObject({ status: 'verified', error: null });
    expect(view.assignment.inventoryStatus).toBe('active');
    const [row] = await h.admin<{ code_enc: Buffer | null; attempts: number }[]>`
      select code_enc, attempts from number_code_requests where phone_number_id = ${phoneId}`;
    expect(row?.attempts).toBe(2);
    expect(row?.code_enc?.toString('utf8')).not.toContain(code);

    // a mesma ligação não reaproveita o pedido
    const replay = await twilioCall('/webhooks/twilio/voice', {
      CallSid: callSid,
      To: '+551130001111',
    });
    expect(replay.body).toContain('<Reject/>');
  });
});

describe('cancelamento', () => {
  it('não cancela número com cliente; cancela o livre e libera na Twilio', async () => {
    const inv = (await api('GET', '/number-inventory')).json().data as {
      id: string;
      phoneE164: string;
      providerRef: string;
    }[];
    const inUse = inv.find((n) => n.phoneE164 === '+551130001111');
    const free = inv.find((n) => n.phoneE164 === '+551130005555');
    const r1 = await api('POST', `/number-inventory/${inUse?.id}/cancel`, { reason: 'teste' });
    expect(r1.statusCode).toBe(409);

    const r2 = await api('POST', `/number-inventory/${free?.id}/cancel`, { reason: 'sobrou' });
    expect(r2.statusCode).toBe(200);
    expect(r2.json()).toMatchObject({ status: 'cancelled' });
    expect(tw.owned.has(free?.providerRef ?? '')).toBe(false);
  });
});
