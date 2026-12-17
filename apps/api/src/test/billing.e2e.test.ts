import type { DbHandle } from '@bm/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BillingService } from '../billing/billing.service';
import { DB } from '../core/tokens';
import { type CustomerAccount, createHarness, type Harness } from './harness';

let h: Harness;
let ana: CustomerAccount;
let bia: CustomerAccount;
let adminCookie: string;
let operatorCookie: string;

beforeAll(async () => {
  h = await createHarness();
  ana = await h.signupCustomer({ company: 'Loja da Ana' });
  bia = await h.signupCustomer({ company: 'Loja da Bia' });
  adminCookie = await h.login(await h.createUser('owner'));
  operatorCookie = await h.login(await h.createUser('operator'));
});
afterAll(async () => {
  await h?.close();
});

const call = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  url: string,
  cookie?: string,
  payload?: unknown,
) =>
  h.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: cookie ? { cookie } : {},
    payload: payload as object,
  });

const plan = {
  code: 'start',
  name: 'Start',
  description: 'Para começar',
  priceMillis: 197_000,
  messagePriceMillis: 85,
  aiCreditsMonthly: 500,
  limits: { numbers: 2, users: 3 },
};

let planId: string;

describe('planos', () => {
  it('só o dono da plataforma cria planos', async () => {
    expect((await call('POST', '/platform/plans', operatorCookie, plan)).statusCode).toBe(403);
    expect((await call('POST', '/platform/plans', ana.cookie, plan)).statusCode).toBe(403);
    const res = await call('POST', '/platform/plans', adminCookie, plan);
    expect(res.statusCode).toBe(201);
    planId = res.json().id;
    expect(res.json()).toMatchObject({
      code: 'start',
      priceMillis: 197_000,
      limits: { numbers: 2, users: 3 },
    });
  });

  it('código repetido e limite desconhecido são recusados', async () => {
    expect((await call('POST', '/platform/plans', adminCookie, plan)).json()).toMatchObject({
      code: 'plan_code_taken',
    });
    const bad = await call('POST', '/platform/plans', adminCookie, {
      ...plan,
      code: 'x-1',
      limits: { foo: 1 },
    });
    expect(bad.statusCode).toBe(400);
  });

  it('planos públicos e ativos aparecem na landing page sem login', async () => {
    await call('POST', '/platform/plans', adminCookie, {
      ...plan,
      code: 'interno',
      name: 'Interno',
      public: false,
    });
    const res = await call('GET', '/public/plans');
    expect(res.statusCode).toBe(200);
    expect(res.json().data.map((p: { code: string }) => p.code)).toEqual(['start']);
  });

  it('editar plano grava auditoria', async () => {
    const res = await call('PATCH', `/platform/plans/${planId}`, adminCookie, {
      priceMillis: 247_000,
    });
    expect(res.json()).toMatchObject({ priceMillis: 247_000 });
    const [a] =
      await h.admin`select action from audit_logs where entity_id = ${planId} and action = 'plan.update'`;
    expect(a).toBeDefined();
  });
});

describe('assinatura e carteira', () => {
  it('admin define o plano da empresa e o cliente vê no resumo', async () => {
    const set = await call('PUT', `/platform/companies/${ana.tenantId}/subscription`, adminCookie, {
      planId,
      status: 'active',
      currentPeriodEnd: '2027-01-17T00:00:00Z',
    });
    expect(set.statusCode).toBe(200);
    const res = await call('GET', `/tenants/${ana.tenantId}/billing`, ana.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      plan: { code: 'start' },
      subscription: { status: 'active' },
      walletBalanceMillis: 0,
      aiCredits: 0,
      usage: { users: 1, numbers: 0 },
    });
  });

  it('recarga e ajuste exigem nota, auditam e somam no saldo', async () => {
    const noNote = await call('POST', `/platform/companies/${ana.tenantId}/wallet`, adminCookie, {
      amountMillis: 50_000,
    });
    expect(noNote.statusCode).toBe(400);
    const top = await call('POST', `/platform/companies/${ana.tenantId}/wallet`, adminCookie, {
      amountMillis: 50_000,
      note: 'PIX recebido 17/12',
      kind: 'topup',
    });
    expect(top.json()).toMatchObject({ balanceMillis: 50_000 });
    const adj = await call('POST', `/platform/companies/${ana.tenantId}/wallet`, adminCookie, {
      amountMillis: -20_000,
      note: 'Correção de lançamento',
    });
    expect(adj.json()).toMatchObject({ balanceMillis: 30_000 });
    const neg = await call('POST', `/platform/companies/${ana.tenantId}/wallet`, adminCookie, {
      amountMillis: -40_000,
      note: 'Deixaria negativo',
    });
    expect(neg.json()).toMatchObject({ code: 'insufficient_balance' });
    const summary = await call('GET', `/tenants/${ana.tenantId}/billing`, ana.cookie);
    expect(summary.json().walletBalanceMillis).toBe(30_000);
    const ledger = await call('GET', `/tenants/${ana.tenantId}/wallet/ledger`, ana.cookie);
    expect(ledger.json().data.map((e: { amountMillis: number }) => e.amountMillis)).toEqual([
      -20_000, 50_000,
    ]);
    const audits =
      await h.admin`select action from audit_logs where tenant_id = ${ana.tenantId} and action like 'wallet.%'`;
    expect(audits).toHaveLength(2);
  });

  it('recargas simultâneas não se perdem', async () => {
    await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        call('POST', `/platform/companies/${bia.tenantId}/wallet`, adminCookie, {
          amountMillis: 1000,
          note: `recarga ${i}`,
          kind: 'topup',
        }),
      ),
    );
    const res = await call('GET', `/tenants/${bia.tenantId}/billing`, bia.cookie);
    expect(res.json().walletBalanceMillis).toBe(5000);
  });

  it('cliente não lê o saldo de outro nem ajusta o próprio', async () => {
    expect((await call('GET', `/tenants/${bia.tenantId}/billing`, ana.cookie)).statusCode).toBe(
      403,
    );
    const self = await call('POST', `/platform/companies/${ana.tenantId}/wallet`, ana.cookie, {
      amountMillis: 1_000_000,
      note: 'quero saldo',
    });
    expect(self.statusCode).toBe(403);
  });

  it('créditos de IA', async () => {
    const res = await call('POST', `/platform/companies/${ana.tenantId}/ai-credits`, adminCookie, {
      amount: 500,
      note: 'Franquia de dezembro',
    });
    expect(res.json()).toMatchObject({ credits: 500 });
  });
});

describe('limites do plano', () => {
  it('passa dentro do limite e barra acima dele', async () => {
    const billing = h.app.get(BillingService);
    const { db } = h.app.get<DbHandle>(DB);
    await expect(
      db.transaction((tx) => billing.assertWithinLimit(tx, ana.tenantId, 'numbers', 1)),
    ).resolves.toBeUndefined();
    await expect(
      db.transaction((tx) => billing.assertWithinLimit(tx, ana.tenantId, 'numbers', 2)),
    ).rejects.toMatchObject({
      code: 'plan_limit',
    });
    // chave sem limite no plano: não limita
    await expect(
      db.transaction((tx) => billing.assertWithinLimit(tx, ana.tenantId, 'contacts', 999_999)),
    ).resolves.toBeUndefined();
    // empresa sem plano: não limita
    await expect(
      db.transaction((tx) => billing.assertWithinLimit(tx, bia.tenantId, 'numbers', 50)),
    ).resolves.toBeUndefined();
  });
});
