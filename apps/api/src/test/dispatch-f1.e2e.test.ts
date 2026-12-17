import { createHmac } from 'node:crypto';
import { createMetaSim, type MetaSim } from '@bm/meta-sim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CampaignEngine } from '../campaigns/campaign-engine.service';
import { ImportProcessor } from '../contacts/import-processor.service';
import { WebhookProcessor } from '../webhooks/webhook-processor.service';
import { createHarness, type Harness, META_APP_SECRET, META_GRAPH_VERSION } from './harness';

/** F1 — vários números, A/B, agendamento, ondas, carteira, finalizar e reenviar incertas. */
let sim: MetaSim;
let h: Harness;
let owner: string;
let operator: string;
let viewer: string;
let tenantId: string;
let phoneA: string;
let phoneB: string;
let tplA: string;
let tplB: string;
let engine: CampaignEngine;
let webhookUrl: string;
let simToken: string;
let firstCampaign: string;
let firstPhones: string[];
const IDS = {
  biz: '506914307656810',
  waba: '102290129340810',
  pnA: '106540352242811',
  pnB: '106540352242812',
};

const api = (cookie: string, method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) =>
  h.app.inject({
    method,
    url: url.startsWith('/platform') ? `/api/v1${url}` : `/api/v1/tenants/${tenantId}${url}`,
    headers: { cookie },
    payload: payload as object,
  });

async function importList(name: string, phones: string[]): Promise<string> {
  const boundary = '----bmf1';
  const csv = ['nome,telefone', ...phones.map((p, i) => `Pessoa ${i},${p}`)].join('\n');
  const fields: Record<string, string> = {
    listName: name,
    originDeclaration: 'customers',
    legalBasis: 'legitimo_interesse',
    declarationAccepted: 'true',
    mapping: JSON.stringify({ phone: 'telefone', name: 'nome' }),
  };
  const parts = Object.entries(fields).map(
    ([k, v]) => `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
  );
  parts.push(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="l.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`,
  );
  const up = await h.app.inject({
    method: 'POST',
    url: `/api/v1/tenants/${tenantId}/imports`,
    headers: { cookie: operator, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.from(parts.join('')),
  });
  expect(up.statusCode, up.body).toBe(202);
  const proc = h.app.get(ImportProcessor);
  await proc.drain();
  await api(operator, 'POST', `/imports/${up.json().id}/confirm`, {});
  await proc.drain();
  return (await api(viewer, 'GET', `/imports/${up.json().id}`)).json().listId;
}

/** Telefones únicos por teste (o limite de pares e a janela de 24 h são por contato). */
let seq = 0;
const phones = (n: number) =>
  Array.from({ length: n }, () => `11 9${String(4000_0000 + seq++).padStart(8, '0')}`);

const VARS = { '1': { source: 'name', fallback: 'cliente' } };
const sent = () => [...sim.state.messages.values()];

async function template(name: string, text: string) {
  const t = await api(operator, 'POST', '/templates', {
    wabaId: (
      await h.admin<
        { id: string }[]
      >`select id from whatsapp_accounts where tenant_id = ${tenantId}`
    )[0]?.id,
    name,
    language: 'pt_BR',
    category: 'MARKETING',
    components: [
      { type: 'BODY', text, example: { body_text: [['Ana']] } },
      { type: 'BUTTONS', buttons: [{ type: 'QUICK_REPLY', text: 'Não quero receber' }] },
    ],
  });
  expect(t.statusCode, t.body).toBe(201);
  const [row] = await h.admin<{ meta: string }[]>`
    select meta_template_id as meta from message_templates where id = ${t.json().id}`;
  const r = await sim.app.inject({
    method: 'POST',
    url: `/_sim/templates/${row?.meta}/review`,
    payload: { event: 'APPROVED' },
  });
  expect(r.statusCode).toBe(200);
  return t.json().id as string;
}

async function run(id: string) {
  await h.admin`update campaign_dispatch set next_run_at = now() where campaign_id = ${id}`;
  await engine.drain();
  return (await api(viewer, 'GET', `/campaigns/${id}`)).json();
}

beforeAll(async () => {
  sim = createMetaSim({ appSecret: META_APP_SECRET, graphVersion: META_GRAPH_VERSION });
  const simUrl = await sim.app.listen({ host: '127.0.0.1', port: 0 });
  h = await createHarness({ metaBaseUrl: simUrl });
  await h.app.listen(0, '127.0.0.1');
  webhookUrl = `${(await h.app.getUrl()).replace('[::1]', '127.0.0.1')}/webhooks/meta`;
  owner = await h.login(await h.createUser('owner'));
  operator = await h.login(await h.createUser('operator'));
  viewer = await h.login(await h.createUser('viewer'));
  engine = h.app.get(CampaignEngine);
  const { token } = sim.state.addFixture(
    {
      business: { id: IDS.biz, name: 'Escola F1' },
      wabas: [
        {
          id: IDS.waba,
          name: 'Escola F1',
          phone_numbers: [
            {
              id: IDS.pnA,
              display_phone_number: '+55 11 3000-0811',
              verified_name: 'Escola',
              status: 'CONNECTED',
            },
            {
              id: IDS.pnB,
              display_phone_number: '+55 11 3000-0812',
              verified_name: 'Escola',
              status: 'CONNECTED',
            },
          ],
        },
      ],
    },
    sim.appId,
  );
  simToken = token;

  tenantId = (
    await h.app.inject({
      method: 'POST',
      url: '/api/v1/tenants',
      headers: { cookie: owner },
      payload: { name: 'Escola F1' },
    })
  ).json().id;
  const c = await api(owner, 'POST', '/assets/partner-share', {
    businessId: IDS.biz,
    wabaId: IDS.waba,
    accessToken: token,
  });
  expect(c.statusCode, c.body).toBe(201);
  const nums = c.json().portfolios[0].wabas[0].phoneNumbers as {
    id: string;
    metaPhoneNumberId: string;
  }[];
  const byMeta = (m: string) =>
    h.admin<{ id: string }[]>`select id from phone_numbers where meta_phone_number_id = ${m}`;
  phoneA = (await byMeta(IDS.pnA))[0]?.id as string;
  phoneB = (await byMeta(IDS.pnB))[0]?.id as string;
  expect(nums).toHaveLength(2);
  tplA = await template('curso_a', 'Oi {{1}}, a turma nova abriu.');
  tplB = await template('curso_b', 'Oi {{1}}, últimas vagas na turma nova.');
  expect((await api(operator, 'POST', '/templates/sync', {})).statusCode).toBe(200);
  await h.admin`update business_portfolios set messaging_limit_value = null, messaging_limit_tier = 'TIER_UNLIMITED' where tenant_id = ${tenantId}`;
});
afterAll(async () => {
  await h?.close();
  await sim?.app.close();
});

const create = async (body: Record<string, unknown>) => {
  const r = await api(operator, 'POST', '/campaigns', {
    templateId: tplA,
    variables: VARS,
    ...body,
  });
  expect(r.statusCode, r.body).toBe(201);
  return r.json().id as string;
};

describe('vários números e A/B', () => {
  it('divide a audiência entre os números e sorteia a variante', async () => {
    firstPhones = phones(10);
    const listId = await importList('Divisão', firstPhones);
    const before = sent().length;
    const id = await create({
      name: 'Dois números',
      listId,
      templateBId: tplB,
      abSplit: 50,
      phoneNumbers: [{ phoneNumberId: phoneA }, { phoneNumberId: phoneB }],
    });
    firstCampaign = id;
    const start = await api(operator, 'POST', `/campaigns/${id}/start`, {});
    expect(start.statusCode, start.body).toBe(200);
    expect(start.json().numbers.map((n: { total: number }) => n.total)).toEqual([5, 5]);
    const done = await run(id);
    expect(done).toMatchObject({ status: 'completed', counts: { sent: 10 } });
    const msgs = sent().slice(before);
    expect(msgs.filter((m) => m.phoneId === IDS.pnA)).toHaveLength(5);
    expect(msgs.filter((m) => m.phoneId === IDS.pnB)).toHaveLength(5);
    const variants = await h.admin<{ variant: string; n: number }[]>`
      select variant, count(*)::int as n from campaign_recipients where campaign_id = ${id} group by variant`;
    const names = new Set(msgs.map((m) => m.template.name));
    // o sorteio é determinístico por contato; com 10 contatos as duas variantes aparecem
    expect(variants.length).toBe(names.size);
    for (const v of variants) {
      expect(
        msgs.filter((m) => m.template.name === (v.variant === 'a' ? 'curso_a' : 'curso_b')),
      ).toHaveLength(v.n);
    }
  });

  it('teto por número; soma dos tetos menor que a audiência é recusada', async () => {
    const listId = await importList('Tetos', phones(6));
    const low = await create({
      name: 'Tetos baixos',
      listId,
      phoneNumbers: [
        { phoneNumberId: phoneA, cap: 2 },
        { phoneNumberId: phoneB, cap: 2 },
      ],
    });
    const r = await api(operator, 'POST', `/campaigns/${low}/start`, {});
    expect(r.statusCode).toBe(422);
    expect(r.json().code).toBe('caps_too_low');
    const ok = await create({
      name: 'Teto em um',
      listId,
      phoneNumbers: [{ phoneNumberId: phoneA, cap: 1 }, { phoneNumberId: phoneB }],
    });
    const s = await api(operator, 'POST', `/campaigns/${ok}/start`, {});
    expect(s.json().numbers.map((n: { total: number }) => n.total)).toEqual([1, 5]);
    await run(ok);
  });

  it('erro do número (131048) pausa só a parte dele; sem número ativo a campanha pausa', async () => {
    const listId = await importList('Queda', phones(8));
    const id = await create({
      name: 'Queda de número',
      listId,
      phoneNumbers: [{ phoneNumberId: phoneA }, { phoneNumberId: phoneB }],
    });
    await api(operator, 'POST', `/campaigns/${id}/start`, {});
    sim.state.errors.push({
      method: 'POST',
      pathIncludes: `${IDS.pnB}/messages`,
      status: 400,
      error: { message: 'Spam rate limit hit', code: 131048 },
      times: 100,
    });
    const c = await run(id);
    expect(c.status).toBe('paused');
    expect(c.pauseReason).toMatch(/3000-0812/);
    const [a, b] = c.numbers;
    expect(a).toMatchObject({ status: 'active', pending: 0 });
    expect(b).toMatchObject({ status: 'paused', pending: 4 });
    expect(b.pauseReason).toMatch(/131048/);
    sim.state.errors.length = 0;
    const resumed = await api(operator, 'POST', `/campaigns/${id}/resume`, {});
    expect(resumed.json().status).toBe('running');
    expect((await run(id)).status).toBe('completed');
  });
});

describe('agendamento e ritmo', () => {
  it('agendada espera a hora; depois roda sozinha', async () => {
    const listId = await importList('Agenda', phones(3));
    const at = new Date(Date.now() + 3600_000);
    const id = await create({
      name: 'Agendada',
      listId,
      phoneNumberId: phoneA,
      scheduledAt: at.toISOString(),
    });
    const s = await api(operator, 'POST', `/campaigns/${id}/start`, {});
    expect(s.json()).toMatchObject({ status: 'scheduled', counts: { pending: 3 } });
    await engine.drain();
    expect((await api(viewer, 'GET', `/campaigns/${id}`)).json().status).toBe('scheduled');
    await h.admin`update campaigns set scheduled_at = now() - interval '1 second' where id = ${id}`;
    expect(await run(id)).toMatchObject({ status: 'completed', counts: { sent: 3 } });
  });

  it('ondas: lote cheio espera o intervalo', async () => {
    const listId = await importList('Ondas', phones(5));
    const id = await create({
      name: 'Ondas',
      listId,
      phoneNumberId: phoneA,
      batchSize: 2,
      batchIntervalMinutes: 60,
    });
    await api(operator, 'POST', `/campaigns/${id}/start`, {});
    const first = await run(id);
    expect(first).toMatchObject({ status: 'running', counts: { sent: 2, pending: 3 } });
    const [d] = await h.admin<{ next: Date }[]>`
      select next_run_at as next from campaign_dispatch where campaign_id = ${id}`;
    expect(d?.next.getTime()).toBeGreaterThan(Date.now() + 55 * 60_000);
    // passou uma hora
    await h.admin`update campaign_recipients set sent_at = sent_at - interval '61 minutes' where campaign_id = ${id}`;
    expect((await run(id)).counts).toMatchObject({ sent: 4, pending: 1 });
  });

  it('fora da janela de horário não envia', async () => {
    const listId = await importList('Janela', phones(2));
    const hour = Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Sao_Paulo',
        hour: 'numeric',
        hourCycle: 'h23',
      }).format(new Date()),
    );
    const id = await create({
      name: 'Janela',
      listId,
      phoneNumberId: phoneA,
      windowStartHour: (hour + 2) % 24,
      windowEndHour: (hour + 4) % 24 || 24,
    });
    await api(operator, 'POST', `/campaigns/${id}/start`, {});
    const c = await run(id);
    expect(c).toMatchObject({ status: 'running', counts: { sent: 0, pending: 2 } });
    await api(operator, 'POST', `/campaigns/${id}/cancel`, {});
  });

  it('valida janela e lote incompletos', async () => {
    const listId = await importList('Validação', phones(1));
    const r = await api(operator, 'POST', '/campaigns', {
      name: 'x',
      listId,
      templateId: tplA,
      variables: VARS,
      phoneNumberId: phoneA,
      batchSize: 10,
    });
    expect(r.statusCode).toBe(400);
  });
});

describe('números, teste, rampa e relatórios', () => {
  it('saúde por número e etiquetas', async () => {
    const tags = await api(operator, 'PUT', `/phone-numbers/${phoneA}/tags`, {
      tags: ['Lançamento', ' lançamento ', 'Suporte', 'Lançamento'],
    });
    expect(tags.statusCode, tags.body).toBe(200);
    expect(tags.json().tags).toEqual(['Lançamento', 'lançamento', 'Suporte']);
    await h.admin`update phone_numbers set quality_rating = 'YELLOW' where id = ${phoneB}`;
    const list = (await api(viewer, 'GET', '/phone-numbers/health')).json().data;
    expect(list).toHaveLength(2);
    const a = list.find((n: { id: string }) => n.id === phoneA);
    const b = list.find((n: { id: string }) => n.id === phoneB);
    expect(a).toMatchObject({ tags: ['Lançamento', 'lançamento', 'Suporte'] });
    expect(a.sent24h).toBeGreaterThan(0);
    expect(a.lastSentAt).toBeTruthy();
    expect(b.issues[0]).toMatch(/atenção/);
    const r = await api(viewer, 'PUT', `/phone-numbers/${phoneA}/tags`, { tags: [] });
    expect(r.statusCode).toBe(403);
  });

  it('mensagem de teste: envia, exige aprovação e tem limite por hora', async () => {
    const before = sent().length;
    const body = {
      phoneNumberId: phoneA,
      templateId: tplA,
      to: '11 98888-7777',
      name: 'Yuri',
      variables: VARS,
    };
    const ok = await api(operator, 'POST', '/messages/test', body);
    expect(ok.statusCode, ok.body).toBe(200);
    const msg = sent()[before];
    expect(msg).toMatchObject({
      to: '5511988887777',
      phoneId: IDS.pnA,
      template: { name: 'curso_a' },
    });
    expect(JSON.stringify(msg?.template.parameters)).toContain('Yuri');

    await h.admin`update tenants set approval_status = 'submitted' where id = ${tenantId}`;
    expect((await api(operator, 'POST', '/messages/test', body)).json().code).toBe(
      'tenant_not_approved',
    );
    await h.admin`update tenants set approval_status = 'approved' where id = ${tenantId}`;

    const wrong = await api(operator, 'POST', '/messages/test', {
      ...body,
      phoneNumberId: phoneB,
      templateId: tplA,
    });
    expect(wrong.statusCode).toBe(200); // mesma WABA
    for (let i = 0; i < 8; i++) await api(operator, 'POST', '/messages/test', body);
    const limited = await api(operator, 'POST', '/messages/test', body);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().code).toBe('test_limit');
  });

  it('rampa: no ilimitado acabou; em 2 mil mostra a metade do limite em 7 dias', async () => {
    let cap = (await api(viewer, 'GET', '/capacity')).json();
    expect(cap.portfolios[0].ramp.path).toBe('max');
    await h.admin`update business_portfolios set messaging_limit_tier = 'TIER_2K', messaging_limit_value = 2000 where tenant_id = ${tenantId}`;
    cap = (await api(viewer, 'GET', '/capacity')).json();
    const p = cap.portfolios[0];
    expect(p.unique7d).toBeGreaterThan(0);
    expect(p.ramp).toMatchObject({ current: 2000, next: 10_000, path: 'automatic', target: 1000 });
    expect(p.ramp.progress).toBeCloseTo(p.unique7d / 1000);
    await h.admin`update business_portfolios set messaging_limit_value = null, messaging_limit_tier = 'TIER_UNLIMITED' where tenant_id = ${tenantId}`;
  });

  it('relatório do disparo: funil, números, variantes, respostas e recomendações', async () => {
    // um contato respondeu
    const from = `55${(firstPhones[0] as string).replace(/\D/g, '')}`;
    const r = await sim.app.inject({
      method: 'POST',
      url: '/_sim/inbound',
      payload: { phoneId: IDS.pnA, from, text: 'Quero saber mais', url: webhookUrl },
    });
    expect(r.statusCode, r.body).toBe(200);
    await h.app.get(WebhookProcessor).drain();
    const rep = (await api(viewer, 'GET', `/campaigns/${firstCampaign}/report`)).json();
    expect(rep.funnel).toMatchObject({ sent: 10, replied: 1, failed: 0, total: 10 });
    expect(rep.byNumber).toHaveLength(2);
    expect(rep.byNumber.map((n: { sent: number }) => n.sent)).toEqual([5, 5]);
    expect(rep.variants.map((v: { template: string }) => v.template).sort()).toEqual([
      'curso_a',
      'curso_b',
    ]);
    expect(rep.daily).toHaveLength(1);
    expect(rep.daily[0].sent).toBe(10);
    expect(Array.isArray(rep.recommendations)).toBe(true);
    const num = (await api(viewer, 'GET', `/phone-numbers/${phoneA}/report?days=7`)).json();
    expect(num.totals.sent).toBeGreaterThan(0);
  });

  it('resposta citando a mensagem do disparo aparece na caixa com o nome da campanha (F2)', async () => {
    const from = `55${(firstPhones[1] as string).replace(/\D/g, '')}`;
    const msg = sent().find((m) => m.to === from);
    expect(msg).toBeTruthy();
    const r = await sim.app.inject({
      method: 'POST',
      url: '/_sim/inbound',
      payload: {
        phoneId: msg?.phoneId,
        from,
        text: 'Qual o valor?',
        contextWamid: msg?.wamid,
        url: webhookUrl,
      },
    });
    expect(r.statusCode, r.body).toBe(200);
    await h.app.get(WebhookProcessor).drain();
    const [m] = await h.admin<{ payload: { campaign?: { id: string } }; reply_to_wamid: string }[]>`
      select payload, reply_to_wamid from inbox_messages
       where tenant_id = ${tenantId} and wamid = ${r.json().wamid}`;
    expect(m?.reply_to_wamid).toBe(msg?.wamid);
    expect(m?.payload.campaign).toMatchObject({ id: firstCampaign, name: expect.any(String) });
  });

  it('CSV com todos os destinatários', async () => {
    const res = await api(viewer, 'GET', `/campaigns/${firstCampaign}/export`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/disparo-dois-numeros\.csv/);
    const lines = res.body
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\n');
    expect(lines[0]).toBe(
      'telefone;nome;status;variante;numero;enviada_em;entregue_em;lida_em;respondeu_em;erro',
    );
    expect(lines).toHaveLength(11);
    expect(lines[1]).toMatch(/^5511\d{9};/);
  });
});

describe('modelos ricos (f1-07)', () => {
  it('imagem no cabeçalho, botão de link com variável e cupom chegam à Meta', async () => {
    const created = await sim.app.inject({
      method: 'POST',
      url: `/${META_GRAPH_VERSION}/${IDS.waba}/message_templates?appsecret_proof=${createHmac('sha256', META_APP_SECRET).update(simToken).digest('hex')}`,
      headers: { authorization: `Bearer ${simToken}` },
      payload: {
        name: 'cupom_natal',
        language: 'pt_BR',
        category: 'MARKETING',
        components: [
          { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['4::aW1n'] } },
          {
            type: 'BODY',
            text: 'Oi {{1}}, seu cupom de Natal chegou.',
            example: { body_text: [['Ana']] },
          },
          {
            type: 'BUTTONS',
            buttons: [
              { type: 'COPY_CODE', example: 'NATAL20' },
              { type: 'URL', text: 'Comprar', url: 'https://loja.com/p/{{1}}', example: ['tenis'] },
              { type: 'QUICK_REPLY', text: 'Não quero receber' },
            ],
          },
        ],
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    const review = await sim.app.inject({
      method: 'POST',
      url: `/_sim/templates/${created.json().id}/review`,
      payload: { event: 'APPROVED' },
    });
    expect(review.statusCode).toBe(200);
    expect((await api(operator, 'POST', '/templates/sync', {})).statusCode).toBe(200);
    const [tpl] = await h.admin<{ id: string }[]>`
      select id from message_templates where tenant_id = ${tenantId} and name = 'cupom_natal'`;
    const listId = await importList('Cupom', phones(2));
    const body = {
      name: 'Cupom de Natal',
      listId,
      templateId: tpl?.id,
      phoneNumbers: [{ phoneNumberId: phoneA }],
      variables: VARS,
    };
    // sem os parâmetros do modelo: recusa dizendo o que falta
    const missing = await api(operator, 'POST', '/campaigns', body);
    expect(missing.statusCode).toBe(422);
    expect(missing.json()).toMatchObject({ code: 'template_params_missing' });
    expect(Object.keys(missing.json().details.fields).sort()).toEqual([
      'buttonUrl.1',
      'couponCode',
      'headerMediaLink',
    ]);
    const bad = await api(operator, 'POST', '/campaigns', {
      ...body,
      templateParams: { headerMediaLink: 'http://inseguro.com/a.jpg' },
    });
    expect(bad.statusCode).toBe(400);

    const before = sent().length;
    const c = await api(operator, 'POST', '/campaigns', {
      ...body,
      templateParams: {
        headerMediaLink: 'https://cdn.loja.com/natal.jpg',
        buttonUrl: { '1': { source: 'fixed', value: 'tênis azul' } },
        couponCode: 'NATAL20',
      },
    });
    expect(c.statusCode, c.body).toBe(201);
    expect((await api(operator, 'POST', `/campaigns/${c.json().id}/start`, {})).statusCode).toBe(
      200,
    );
    await run(c.json().id);
    const msgs = sent().slice(before);
    expect(msgs).toHaveLength(2);
    expect(msgs[0]?.template.components).toEqual([
      {
        type: 'header',
        parameters: [{ type: 'image', image: { link: 'https://cdn.loja.com/natal.jpg' } }],
      },
      { type: 'body', parameters: [{ type: 'text', text: expect.any(String) }] },
      {
        type: 'button',
        sub_type: 'url',
        index: '1',
        parameters: [{ type: 'text', text: 't%C3%AAnis%20azul' }],
      },
      {
        type: 'button',
        sub_type: 'copy_code',
        index: '0',
        parameters: [{ type: 'coupon_code', coupon_code: 'NATAL20' }],
      },
    ]);
    expect((await run(c.json().id)).counts).toMatchObject({ sent: 2, failed: 0 });
  });
});

describe('conexão reserva (f1-10)', () => {
  it('cadastra a reserva e troca sozinho quando o token principal cai, sem pausar', async () => {
    const [w] = await h.admin<{ id: string; conn: string }[]>`
      select id, connection_id as conn from whatsapp_accounts where tenant_id = ${tenantId}`;
    const wabaId = w?.id as string;
    // token que não enxerga a conta: recusado
    const stranger = await api(operator, 'PUT', `/assets/wabas/${wabaId}/standby`, {
      accessToken: 'EAASIMtokenqualquerquenaoexiste0000',
    });
    expect(stranger.statusCode).toBe(422);
    expect(stranger.json().code).toBe('standby_no_access');
    expect(
      (await api(viewer, 'PUT', `/assets/wabas/${wabaId}/standby`, { accessToken: 'x'.repeat(30) }))
        .statusCode,
    ).toBe(403);

    // segundo token do mesmo cliente, com acesso à mesma conta
    const info = sim.state.tokens.get(simToken);
    if (!info) throw new Error('token da fixture sumiu');
    const reserve = 'EAASIMreservadocliente000000000000000';
    sim.state.tokens.set(reserve, { ...info, assets: new Set(info.assets), valid: true });
    const ok = await api(operator, 'PUT', `/assets/wabas/${wabaId}/standby`, {
      accessToken: reserve,
    });
    expect(ok.statusCode, ok.body).toBe(200);
    const standbyId = ok.json().standbyConnectionId as string;
    const assets = (await api(viewer, 'GET', '/assets')).json();
    expect(JSON.stringify(assets)).not.toContain(reserve);
    expect(assets.portfolios[0].wabas[0].standbyConnectionId).toBe(standbyId);

    // disparo; o token principal cai no meio
    const listId = await importList('Reserva', phones(4));
    const c = await api(operator, 'POST', '/campaigns', {
      name: 'Com reserva',
      listId,
      templateId: tplA,
      phoneNumbers: [{ phoneNumberId: phoneA }],
      variables: VARS,
    });
    expect(c.statusCode, c.body).toBe(201);
    expect((await api(operator, 'POST', `/campaigns/${c.json().id}/start`, {})).statusCode).toBe(
      200,
    );
    info.valid = false;
    let camp = await run(c.json().id);
    for (let i = 0; i < 3 && camp.counts.pending > 0; i++) camp = await run(c.json().id);
    expect(camp.status).toBe('completed');
    expect(camp.counts).toMatchObject({ sent: 4, failed: 0, pending: 0 });

    const [after] = await h.admin<{ conn: string; standby: string; old: string }[]>`
      select w.connection_id as conn, w.standby_connection_id as standby, mc.status as old
        from whatsapp_accounts w join meta_connections mc on mc.id = w.standby_connection_id
       where w.id = ${wabaId}`;
    expect(after).toMatchObject({ conn: standbyId, standby: w?.conn, old: 'broken' });
    const [audit] = await h.admin<{ n: number }[]>`
      select count(*)::int as n from audit_logs where action = 'waba.failover' and entity_id = ${wabaId}`;
    expect(audit?.n).toBe(1);
    info.valid = true;
  });
});

describe('carteira', () => {
  let planId: string;
  const balance = async () =>
    (await api(viewer, 'GET', '/billing')).json().walletBalanceMillis as number;

  it('com plano: sem saldo não começa; com saldo reserva e no fim cobra só o enviado', async () => {
    const plan = await api(owner, 'POST', '/platform/plans', {
      code: 'f1-teste',
      name: 'F1',
      priceMillis: 0,
      messagePriceMillis: 100,
      aiCreditsMonthly: 0,
      limits: {},
    });
    expect(plan.statusCode, plan.body).toBe(201);
    planId = plan.json().id;
    const sub = await api(owner, 'PUT', `/platform/companies/${tenantId}/subscription`, {
      planId,
      status: 'active',
    });
    expect(sub.statusCode, sub.body).toBe(200);

    const listId = await importList('Cobrança', phones(4));
    const est = (await api(viewer, 'GET', `/campaigns/estimate?listId=${listId}`)).json();
    expect(est).toMatchObject({ audience: 4, priceMillis: 100, costMillis: 400, enough: false });
    const id = await create({ name: 'Cobrada', listId, phoneNumberId: phoneA });
    const poor = await api(operator, 'POST', `/campaigns/${id}/start`, {});
    expect(poor.statusCode).toBe(409);
    expect(poor.json()).toMatchObject({
      code: 'insufficient_balance',
      details: { missingMillis: 400 },
    });

    await api(owner, 'POST', `/platform/companies/${tenantId}/wallet`, {
      kind: 'topup',
      amountMillis: 1000,
      note: 'PIX teste',
    });
    const s = await api(operator, 'POST', `/campaigns/${id}/start`, {});
    expect(s.json()).toMatchObject({ reservedMillis: 400, messagePriceMillis: 100 });
    expect(await balance()).toBe(600);
    // uma das mensagens falha na Meta (não é cobrada)
    sim.state.errors.push({
      method: 'POST',
      pathIncludes: '/messages',
      status: 400,
      error: { message: 'Message undeliverable', code: 131026 },
    });
    const done = await run(id);
    expect(done).toMatchObject({ status: 'completed', reservedMillis: 0, chargedCount: 3 });
    expect(await balance()).toBe(700);
    const ledger = await h.admin<{ kind: string; amount: string }[]>`
      select kind, amount_millis::text as amount from wallet_ledger where campaign_id = ${id} order by created_at`;
    expect(ledger.map((l) => [l.kind, Number(l.amount)])).toEqual([
      ['reserve', -400],
      ['release', 400],
      ['debit', -300],
    ]);
  });

  it('finalizar antes do fim devolve a reserva do que não saiu', async () => {
    const listId = await importList('Finalizar', phones(3));
    const id = await create({ name: 'Finalizada', listId, phoneNumberId: phoneA });
    const before = await balance();
    await api(operator, 'POST', `/campaigns/${id}/start`, {});
    expect(await balance()).toBe(before - 300);
    const f = await api(operator, 'POST', `/campaigns/${id}/finish`, {});
    expect(f.json()).toMatchObject({
      status: 'completed',
      counts: { cancelled: 3 },
      reservedMillis: 0,
    });
    expect(await balance()).toBe(before);
    // acerto é idempotente
    await h.admin`update campaign_dispatch set next_run_at = now()`;
    await engine.drain();
    expect(await balance()).toBe(before);
  });

  it('reenviar incertas: só as sem wamid, com nova reserva e cobrança', async () => {
    const listId = await importList('Incertas', phones(3));
    const id = await create({ name: 'Incertas', listId, phoneNumberId: phoneA });
    await api(operator, 'POST', `/campaigns/${id}/start`, {});
    await run(id);
    const before = await balance();
    // duas viraram incertas (uma delas com wamid: a Meta aceitou, não reenvia)
    await h.admin`
      update campaign_recipients set status = 'uncertain', wamid = null
       where id in (select id from campaign_recipients where campaign_id = ${id} order by id limit 1)`;
    await h.admin`
      update campaign_recipients set status = 'uncertain'
       where id in (select id from campaign_recipients where campaign_id = ${id} order by id offset 1 limit 1)`;
    await h.admin`update campaigns set charged_count = 1 where id = ${id}`;
    const r = await api(operator, 'POST', `/campaigns/${id}/retry-uncertain`, {});
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json()).toMatchObject({ status: 'running', reservedMillis: 100 });
    // limite de pares da Meta: o mesmo contato só recebe de novo depois de 6 s
    await h.admin`update capacity_usage set last_sent_at = now() - interval '1 minute' where tenant_id = ${tenantId}`;
    const done = await run(id);
    expect(done.counts).toMatchObject({ sent: 2, uncertain: 1 });
    // cobrou a reenviada (2 aceitas, 1 já cobrada)
    expect(await balance()).toBe(before - 100);
    const again = await api(operator, 'POST', `/campaigns/${id}/retry-uncertain`, {});
    expect(again.json().code).toBe('nothing_to_retry');
  });

  it('empresa de cliente sem plano não dispara', async () => {
    await api(owner, 'PUT', `/platform/companies/${tenantId}/subscription`, {
      planId: null,
      status: 'trial',
    });
    const u = await h.createUser('viewer');
    await h.admin`update users set kind = 'customer' where id = ${u.id}`;
    await h.admin`insert into tenant_members (tenant_id, user_id, role) values (${tenantId}, ${u.id}, 'owner')`;
    const listId = await importList('Sem plano', phones(1));
    const est = (await api(viewer, 'GET', `/campaigns/estimate?listId=${listId}`)).json();
    expect(est).toMatchObject({ priceMillis: null, enough: false });
    expect(est.reason).toMatch(/plano/);
    const id = await create({ name: 'Sem plano', listId, phoneNumberId: phoneA });
    const r = await api(operator, 'POST', `/campaigns/${id}/start`, {});
    expect(r.json().code).toBe('no_plan');
  });
});
