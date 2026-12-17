import { createMetaSim, type MetaSim } from '@bm/meta-sim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness, META_APP_SECRET, META_GRAPH_VERSION } from './harness';

let sim: MetaSim;
let h: Harness;
let ownerCookie: string;
let viewerCookie: string;

beforeAll(async () => {
  sim = createMetaSim({ appSecret: META_APP_SECRET, graphVersion: META_GRAPH_VERSION });
  const simUrl = await sim.app.listen({ host: '127.0.0.1', port: 0 });
  h = await createHarness({
    metaBaseUrl: simUrl,
    env: {
      META_APP_ID: sim.appId,
      META_ES_CONFIG_ID: '987654321012345',
      PUBLIC_BASE_URL: 'https://painel.exemplo.test',
    },
  });
  ownerCookie = await h.login(await h.createUser('owner'));
  viewerCookie = await h.login(await h.createUser('viewer'));
});
afterAll(async () => {
  await h?.close();
  await sim?.app.close();
});

let seq = 0;
/** Simula o cliente concluindo o fluxo na Meta: devolve o código do FB.login e os IDs do FINISH. */
async function signupOnMeta(opts: { scopes?: string[] } = {}) {
  seq++;
  const n = String(seq).padStart(6, '0');
  const ids = { biz: `7069143${n}01`, waba: `7022901${n}02`, pn: `7065403${n}03` };
  const res = await sim.app.inject({
    method: 'POST',
    url: '/_sim/embedded-signup',
    payload: {
      scopes: opts.scopes,
      business: { id: ids.biz, name: `Empresa ${seq}`, verification_status: 'verified' },
      wabas: [
        {
          id: ids.waba,
          name: `WABA ES ${seq}`,
          currency: 'BRL',
          phone_numbers: [
            {
              id: ids.pn,
              display_phone_number: `+55 11 9${String(2000_0000 + seq).slice(-8)}`,
              verified_name: `Empresa ${seq}`,
              code_verification_status: 'VERIFIED',
              status: 'PENDING',
              quality_rating: 'UNKNOWN',
            },
          ],
        },
      ],
    },
  });
  const { code } = res.json() as { code: string };
  return { ...ids, code };
}

async function newTenant(name = 'Cliente ES') {
  const res = await h.app.inject({
    method: 'POST',
    url: '/api/v1/tenants',
    headers: { cookie: ownerCookie },
    payload: { name },
  });
  expect(res.statusCode).toBe(201);
  return res.json().id as string;
}

async function newLink(tenantId: string) {
  const res = await h.app.inject({
    method: 'POST',
    url: `/api/v1/tenants/${tenantId}/onboarding-links`,
    headers: { cookie: ownerCookie },
  });
  expect(res.statusCode).toBe(201);
  const body = res.json() as { id: string; url: string };
  const token = body.url.split('/connect/')[1] as string;
  return { ...body, token };
}

const complete = (token: string, payload: Record<string, unknown>) =>
  h.app.inject({ method: 'POST', url: `/api/v1/connect/${token}/complete`, payload });

describe('Embedded Signup (S7)', () => {
  it('gera link de uso único com a URL pública e só o hash no banco', async () => {
    const tenantId = await newTenant();
    const link = await newLink(tenantId);
    expect(link.url).toMatch(/^https:\/\/painel\.exemplo\.test\/app\/connect\/[A-Za-z0-9_-]{40,}$/);
    const [row] = await h.admin<{ token_hash: Buffer }[]>`
      select token_hash from onboarding_links where id = ${link.id}`;
    expect(row?.token_hash.toString('hex')).not.toContain(link.token);

    const list = await h.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${tenantId}/onboarding-links`,
      headers: { cookie: viewerCookie },
    });
    expect(list.json()).toMatchObject({
      enabled: true,
      links: [{ id: link.id, status: 'pending' }],
    });
    expect(JSON.stringify(list.json())).not.toContain(link.token);
  });

  it('viewer não gera link', async () => {
    const tenantId = await newTenant();
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${tenantId}/onboarding-links`,
      headers: { cookie: viewerCookie },
    });
    expect(res.statusCode).toBe(403);
  });

  it('página pública: dados do app sem sessão; token desconhecido = 410', async () => {
    const tenantId = await newTenant('Padaria do Zé');
    const { token } = await newLink(tenantId);
    const info = await h.app.inject({ method: 'GET', url: `/api/v1/connect/${token}` });
    expect(info.statusCode).toBe(200);
    expect(info.json()).toEqual({
      tenantName: 'Padaria do Zé',
      appId: sim.appId,
      configId: '987654321012345',
      graphVersion: META_GRAPH_VERSION,
    });
    const bad = await h.app.inject({ method: 'GET', url: `/api/v1/connect/${'x'.repeat(43)}` });
    expect(bad.statusCode).toBe(410);
    expect(bad.json().code).toBe('link_invalid');
  });

  it('conclui: troca o código, cadastra ativos, assina webhooks, registra o número e consome o link', async () => {
    const tenantId = await newTenant();
    const { token, id: linkId } = await newLink(tenantId);
    const meta = await signupOnMeta();
    const res = await complete(token, {
      code: meta.code,
      businessId: meta.biz,
      wabaId: meta.waba,
      phoneNumberId: meta.pn,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'connected', number: { registered: true } });

    // ativos do cliente, conexão do tipo business_integration (token nunca exposto)
    const assets = await h.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${tenantId}/assets`,
      headers: { cookie: ownerCookie },
    });
    const view = assets.json();
    expect(view.connections).toMatchObject([
      { method: 'embedded_signup', kind: 'business_integration', status: 'active', ownApp: false },
    ]);
    const waba = view.portfolios[0].wabas[0];
    expect(waba).toMatchObject({ metaWabaId: meta.waba, webhooksSubscribed: true });
    expect(waba.phoneNumbers[0]).toMatchObject({
      metaPhoneNumberId: meta.pn,
      registrationStatus: 'registered',
    });
    // na "Meta": app assinado na WABA e número registrado com PIN de 6 dígitos
    expect(sim.state.subscribedApps.get(meta.waba)?.has(sim.appId)).toBe(true);
    const phone = sim.state.objects.get(meta.pn)?.data;
    expect(phone?.status).toBe('CONNECTED');
    expect(String(phone?.two_step_pin)).toMatch(/^\d{6}$/);

    // link consumido
    const again = await h.app.inject({ method: 'GET', url: `/api/v1/connect/${token}` });
    expect(again.statusCode).toBe(410);
    const [row] = await h.admin<{ status: string }[]>`
      select status from onboarding_links where id = ${linkId}`;
    expect(row?.status).toBe('completed');
    const audit = await h.admin<{ action: string }[]>`
      select action from audit_logs where tenant_id = ${tenantId} order by created_at`;
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'onboarding.link.create',
        'assets.connect',
        'number.register',
        'onboarding.completed',
      ]),
    );
  });

  it('descobre a WABA pelo token quando o evento não informa', async () => {
    const tenantId = await newTenant();
    const { token } = await newLink(tenantId);
    const meta = await signupOnMeta();
    const res = await complete(token, { code: meta.code, businessId: meta.biz });
    expect(res.statusCode).toBe(200);
    expect(res.json().number).toMatchObject({ registered: false, error: 'no_phone_number' });
  });

  it('recusa WABA que o token não alcança e mantém o link utilizável', async () => {
    const tenantId = await newTenant();
    const { token } = await newLink(tenantId);
    const meta = await signupOnMeta();
    const other = await signupOnMeta();
    const res = await complete(token, {
      code: meta.code,
      businessId: meta.biz,
      wabaId: other.waba,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe('waba_not_authorized');
    const info = await h.app.inject({ method: 'GET', url: `/api/v1/connect/${token}` });
    expect(info.statusCode).toBe(200);
  });

  it('exige as permissões do WhatsApp no token', async () => {
    const tenantId = await newTenant();
    const { token } = await newLink(tenantId);
    const meta = await signupOnMeta({ scopes: ['whatsapp_business_management'] });
    const res = await complete(token, { code: meta.code, businessId: meta.biz, wabaId: meta.waba });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({
      code: 'meta_missing_permissions',
      details: { missing: ['whatsapp_business_messaging'] },
    });
  });

  it('código já usado ou inválido: erro da Meta traduzido, link continua pendente', async () => {
    const tenantId = await newTenant();
    const { token } = await newLink(tenantId);
    const res = await complete(token, { code: 'codigo-que-nao-existe', businessId: '123456789' });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.json())).not.toContain('codigo-que-nao-existe');
    const [failed] = await h.admin<{ after: { stage: string } }[]>`
      select after from audit_logs where tenant_id = ${tenantId} and action = 'onboarding.failed'`;
    expect(failed?.after.stage).toBe('code_exchange');
  });

  it('registra cancelamento do fluxo na auditoria', async () => {
    const tenantId = await newTenant();
    const { token } = await newLink(tenantId);
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/connect/${token}/events`,
      payload: { event: 'CANCEL', currentStep: 'PHONE_NUMBER_SETUP' },
    });
    expect(res.statusCode).toBe(200);
    const [row] = await h.admin<{ after: { currentStep: string } }[]>`
      select after from audit_logs where tenant_id = ${tenantId} and action = 'onboarding.cancelled'`;
    expect(row?.after.currentStep).toBe('PHONE_NUMBER_SETUP');
  });

  it('link revogado deixa de funcionar', async () => {
    const tenantId = await newTenant();
    const { token, id } = await newLink(tenantId);
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${tenantId}/onboarding-links/${id}/revoke`,
      headers: { cookie: ownerCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().links[0].status).toBe('revoked');
    const info = await h.app.inject({ method: 'GET', url: `/api/v1/connect/${token}` });
    expect(info.statusCode).toBe(410);
  });

  it('ativos conectados por um cliente não entram em outro', async () => {
    const a = await newTenant();
    const b = await newTenant();
    const meta = await signupOnMeta();
    const linkA = await newLink(a);
    expect(
      (await complete(linkA.token, { code: meta.code, businessId: meta.biz, wabaId: meta.waba }))
        .statusCode,
    ).toBe(200);
    // o mesmo cliente da Meta tenta conectar a mesma WABA pelo link de outro cliente
    const again = await sim.app.inject({
      method: 'POST',
      url: '/_sim/embedded-signup',
      payload: { business: { id: meta.biz }, wabas: [{ id: meta.waba }] },
    });
    const linkB = await newLink(b);
    const res = await complete(linkB.token, {
      code: again.json().code,
      businessId: meta.biz,
      wabaId: meta.waba,
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().code).toBe('asset_owned_by_other_tenant');
  });
});
