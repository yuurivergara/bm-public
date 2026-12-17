import { type APIRequestContext, type Browser, expect, test } from '@playwright/test';
import {
  createCustomer,
  createPlatformAdmin,
  db,
  expectNoHorizontalOverflow,
  loginAs,
  randomCnpj,
  shot,
} from '../src/helpers';

/** Cliente em outro navegador, com os dados da empresa já enviados para análise. */
async function submittedCustomer(browser: Browser, company: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const customer = await createCustomer(page, company);
  const res = await page.request.put(`/api/v1/tenants/${customer.tenantId}/profile`, {
    data: {
      legalName: `${company} Ltda`,
      cnpj: randomCnpj(),
      website: 'exemplo.com.br',
      segment: 'Cursos online',
      contactsOrigin: 'Alunos que marcaram a caixa de WhatsApp no checkout',
      monthlyVolume: '10k-100k',
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  return { ...customer, ctx, page, request: page.request as APIRequestContext };
}

test.describe('área admin', () => {
  test('aprovações: aprovar e pedir ajuste com nota', async ({ page, browser }, info) => {
    const tag = Math.random().toString(16).slice(2, 6);
    const a = await submittedCustomer(browser, `Escola A ${tag}`);
    const b = await submittedCustomer(browser, `Escola B ${tag}`);
    await loginAs(page, await createPlatformAdmin());

    await page.goto('/app/admin/aprovacoes');
    await expect(page.getByRole('heading', { name: 'Aprovações' })).toBeVisible();
    const cardA = page.locator(`[data-company="${a.tenantId}"]`);
    const cardB = page.locator(`[data-company="${b.tenantId}"]`);
    await expect(cardA).toContainText('Alunos que marcaram a caixa');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'admin-aprovacoes');

    await cardA.getByRole('button', { name: 'Aprovar' }).click();
    await page.getByRole('button', { name: 'Aprovar empresa' }).click();
    await expect(page.getByText(`Escola A ${tag} aprovada.`)).toBeVisible();
    await expect(cardA).toHaveCount(0);

    await cardB.getByRole('button', { name: 'Pedir ajuste' }).click();
    const send = page.getByRole('button', { name: 'Enviar pedido de ajuste' });
    await expect(send).toBeDisabled();
    await page
      .getByLabel('O que o cliente precisa corrigir')
      .fill('O site informado não abre; mande o endereço da página de vendas.');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'admin-pedir-ajuste');
    await send.click();
    await expect(page.getByText(`Pedido de ajuste enviado para Escola B ${tag}.`)).toBeVisible();

    await page.getByRole('tab', { name: 'Precisam de ajuste' }).click();
    await expect(cardB).toContainText('O site informado não abre');

    // o cliente vê a decisão
    await a.page.goto('/app/inicio');
    await expect(a.page.getByRole('main').getByText('Aprovada')).toBeVisible();
    await b.page.goto('/app/empresa');
    await expect(b.page.getByText('O site informado não abre').first()).toBeVisible();
    await a.ctx.close();
    await b.ctx.close();
  });

  test('planos: criar e ver no site', async ({ page }, info) => {
    await loginAs(page, await createPlatformAdmin());
    const code = `e2e-admin-${Math.random().toString(16).slice(2, 7)}`;
    // o site mostra todo plano público: o afterEach apaga os planos deste arquivo
    await page.goto('/app/admin/planos');
    await page.getByRole('button', { name: 'Novo plano' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Nome').fill(`Pro ${code}`);
    await dialog.getByLabel('Código').fill(code);
    await dialog.getByLabel('Mensalidade (R$)').fill('197,00');
    await dialog.getByLabel('Preço por mensagem (R$)').fill('abc');
    await dialog.getByRole('button', { name: 'Criar plano' }).click();
    await expect(dialog.getByText('Valor em reais, ex.: 0,085')).toBeVisible();
    await dialog.getByLabel('Preço por mensagem (R$)').fill('0,085');
    await expect(dialog.getByText('Valor em reais, ex.: 0,085')).toHaveCount(0);
    await dialog.getByLabel('Números', { exact: true }).fill('3');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'admin-novo-plano');
    await dialog.getByRole('button', { name: 'Criar plano' }).click();
    await expect(dialog).toHaveCount(0);
    const row = page
      .getByRole('row')
      .filter({ hasText: code })
      .or(page.getByRole('listitem').filter({ hasText: code }));
    await expect(row.first()).toContainText('R$ 197,00');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'admin-planos');

    const plans = await page.request.get('/api/v1/public/plans');
    const body = await plans.json();
    expect(body.data.map((p: { code: string }) => p.code)).toContain(code);
  });

  test.afterEach(async () => {
    await db()`delete from plans where code like 'e2e-admin-%'`;
  });

  test('cobrança da empresa: lançar recarga e o cliente vê no extrato', async ({
    page,
    browser,
  }, info) => {
    const c = await submittedCustomer(
      browser,
      `Loja Saldo ${Math.random().toString(16).slice(2, 6)}`,
    );
    await loginAs(page, await createPlatformAdmin());
    await page.goto(`/app/admin/clientes/${c.tenantId}/cobranca`);
    await expect(page.getByTestId('admin-balance')).toHaveText('R$ 0,00');
    await page.getByLabel('Valor (R$)').fill('150,00');
    await page.getByLabel('Nota no extrato').fill('PIX de 17/12');
    await page.getByRole('button', { name: 'Lançar na carteira' }).click();
    await expect(page.getByText('Lançado. Saldo agora: R$ 150,00.')).toBeVisible();
    await expect(page.getByTestId('admin-balance')).toHaveText('R$ 150,00');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'admin-cobranca-empresa');

    await c.page.goto('/app/cobranca');
    await expect(c.page.getByText('PIX de 17/12').filter({ visible: true }).first()).toBeVisible();
    await expect(c.page.getByText('R$ 150,00').filter({ visible: true }).first()).toBeVisible();
    await c.ctx.close();
  });
});
