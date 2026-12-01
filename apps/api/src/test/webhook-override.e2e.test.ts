import { createMetaSim, type MetaSim } from '@bm/meta-sim';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MetaPoller } from '../assets/meta-poller.service';
import {
  createHarness,
  type Harness,
  META_APP_SECRET,
  META_GRAPH_VERSION,
  META_VERIFY_TOKEN,
} from './harness';

/**
 * App da plataforma compartilhado com outro produto (a URL de webhook do app é dele): as WABAs
 * conectadas pelo app da plataforma pedem o desvio de `messages` para o painel, e templates/conta
 * são buscados na Meta pelo MetaPoller. docs/10 §14.
 */
const OVERRIDE = 'https://painel.exemplo.test/webhooks/meta';
let sim: MetaSim;
let h: Harness;
let owner: string;

beforeAll(async () => {
  sim = createMetaSim({ appSecret: META_APP_SECRET, graphVersion: META_GRAPH_VERSION });
  const simUrl = await sim.app.listen({ host: '127.0.0.1', port: 0 });
  h = await createHarness({
    metaBaseUrl: simUrl,
    env: { META_APP_ID: sim.appId, META_WEBHOOK_OVERRIDE_URL: OVERRIDE },
  });
  owner = await h.login(await h.createUser('owner'));
});
afterAll(async () => {
  await h?.close();
  await sim?.app.close();
});

let seq = 0;
async function setup() {
  seq++;
  const n = String(seq).padStart(4, '0');
  const ids = { biz: `5069143${n}01`, waba: `1022901${n}02`, pn: `1065403${n}03` };
  const { token } = sim.state.addFixture(
    {
      business: { id: ids.biz, name: `Loja ${seq}` },
      wabas: [
        {
          id: ids.waba,
          name: `WABA ${seq}`,
          currency: 'BRL',
          phone_numbers: [
            { id: ids.pn, display_phone_number: `+55 11 3000-${n}`, status: 'CONNECTED' },
          ],
        },
      ],
    },
    sim.appId,
  );
  const tenantId = (
    await h.app.inject({
      method: 'POST',
      url: '/api/v1/tenants',
      headers: { cookie: owner },
      payload: { name: `Cliente ${seq}` },
    })
  ).json().id as string;
  const res = await h.app.inject({
    method: 'POST',
    url: `/api/v1/tenants/${tenantId}/assets/partner-share`,
    headers: { cookie: owner },
    payload: { businessId: ids.biz, wabaId: ids.waba, accessToken: token },
  });
  expect(res.statusCode).toBe(201);
  return { ...ids, tenantId, wabaRowId: res.json().portfolios[0].wabas[0].id as string };
}

describe('desvio de webhook por WABA', () => {
  it('conexão pelo app da plataforma pede o desvio com o verify token do painel', async () => {
    const { waba } = await setup();
    expect(sim.state.webhookOverrides.get(waba)).toEqual({
      uri: OVERRIDE,
      verifyToken: META_VERIFY_TOKEN,
    });
  });
});

describe('MetaPoller', () => {
  it('busca na Meta o resultado dos templates em análise e ressincroniza os ativos', async () => {
    const { tenantId, wabaRowId } = await setup();
    const created = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${tenantId}/templates`,
      headers: { cookie: owner },
      payload: {
        wabaId: wabaRowId,
        name: 'aviso_pedido',
        category: 'UTILITY',
        parameterFormat: 'NAMED',
        components: [
          {
            type: 'body',
            text: 'Olá, {{nome}}! Seu pedido saiu.',
            example: { body_text_named_params: [{ param_name: 'nome', example: 'Ana' }] },
          },
        ],
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().status).toBe('PENDING');

    // aprovado na Meta, mas o webhook de template foi para a URL do app (outro produto)
    await sim.app.inject({
      method: 'POST',
      url: `/_sim/templates/${created.json().metaTemplateId}/review`,
      payload: { event: 'APPROVED' },
    });

    const poller = h.app.get(MetaPoller);
    const first = await poller.tick(Date.now());
    expect(first.templates).toContain(tenantId);
    expect(first.assets).toContain(tenantId);
    const [row] = await h.admin<{ status: string }[]>`
      select status from message_templates where tenant_id = ${tenantId}`;
    expect(row?.status).toBe('APPROVED');

    // nada pendente e sincronização completa recente: o ciclo seguinte não chama a Meta
    const second = await poller.tick(Date.now() + 60_000);
    expect(second.templates).not.toContain(tenantId);
    expect(second.assets).not.toContain(tenantId);
  });
});
