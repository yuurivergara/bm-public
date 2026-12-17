import { expect, test } from '@playwright/test';
import {
  apiLogin,
  createCustomer,
  createPlatformAdmin,
  expectNoHorizontalOverflow,
  randomCnpj,
  shot,
} from '../src/helpers';

const ROUTES: [string, string][] = [
  ['/app/inicio', 'Para o primeiro disparo'],
  ['/app/empresa', 'Empresa'],
  ['/app/whatsapp', 'Conexão WhatsApp'],
  ['/app/numero', 'Números'],
  ['/app/modelos', 'Modelos de mensagem'],
  ['/app/contatos', 'Contatos'],
  ['/app/opt-out', 'Opt-out'],
  ['/app/disparos', 'Disparos'],
  ['/app/projetos', 'Projetos'],
  ['/app/cobranca', 'Cobrança'],
];

test.describe('área do cliente', () => {
  test('envia a empresa → admin aprova → disparo liberado', async ({ page, request }, info) => {
    const customer = await createCustomer(page, 'Loja da Carla');
    await page.goto('/app/inicio');
    const disparo = page.locator('[data-step="disparo"]');
    await expect(disparo).toContainText('Libera quando a empresa for aprovada.');
    await expect(disparo.getByRole('link')).toHaveCount(0);
    await shot(page, info, 'cliente-inicio');

    await page.locator('[data-step="empresa"]').getByRole('link', { name: 'Preencher' }).click();
    await expect(page).toHaveURL(/\/app\/empresa$/);
    await page.getByLabel('Razão social').fill('Carla Comércio Ltda');
    await page.getByLabel('CNPJ').fill(randomCnpj());
    await page.getByLabel('Site ou página de vendas').fill('lojadacarla.com.br');
    await page.getByLabel('Segmento').fill('Moda');
    await page
      .getByLabel('De onde vêm seus contatos?')
      .fill('Clientes que compraram na loja e marcaram a caixa de WhatsApp no checkout');
    await page.getByLabel('Volume esperado').selectOption('10k-100k');
    await page.getByRole('button', { name: 'Enviar para análise' }).click();
    await expect(page.getByText('Dados enviados para análise.')).toBeVisible();
    await expect(page.getByRole('main').getByText('Em análise').first()).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'cliente-empresa');

    // a equipe da plataforma aprova pela API
    const admin = await createPlatformAdmin();
    await apiLogin(request, admin);
    const ok = await request.post(`/api/v1/platform/approvals/${customer.tenantId}/approve`, {
      data: {},
    });
    expect(ok.status()).toBe(200);

    await page.goto('/app/inicio');
    await expect(page.getByRole('main').getByText('Aprovada')).toBeVisible();
    await expect(disparo).not.toContainText('Libera quando a empresa for aprovada.');
    await expect(disparo.getByRole('link', { name: 'Novo disparo' })).toBeVisible();
    await expect(page.locator('[data-step="empresa"]')).toHaveAttribute('data-done', 'true');
  });

  test('todas as telas do cliente abrem sem rolagem horizontal', async ({ page }, info) => {
    await createCustomer(page, 'Loja do Davi');
    for (const [url, heading] of ROUTES) {
      await page.goto(url);
      await expect(page.getByRole('heading', { name: heading }).first(), url).toBeVisible();
      await expect(page.getByText('Sem acesso')).toHaveCount(0);
      await expectNoHorizontalOverflow(page);
      await shot(page, info, `cliente${url.replace('/app', '').replace(/\//g, '-')}`);
    }
  });

  test('projetos: criar, organizar e excluir', async ({ page }, info) => {
    await createCustomer(page, 'Loja da Eva');
    await page.goto('/app/projetos');
    await page.getByRole('button', { name: 'Criar o primeiro projeto' }).click();
    await page.getByLabel('Nome do projeto').fill('Black Friday');
    await page.getByRole('button', { name: 'Criar projeto' }).click();
    const card = page.getByRole('listitem').filter({ hasText: 'Black Friday' });
    await expect(card).toContainText('0 listas, 0 modelos, 0 disparos');
    await card.getByRole('button', { name: 'Organizar' }).click();
    await expect(page.getByRole('dialog')).toContainText('Nada para organizar aqui ainda.');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'cliente-projetos-organizar');
    await page.getByRole('dialog').getByRole('button', { name: 'Fechar' }).last().click();
    await card.getByRole('button', { name: 'Excluir' }).click();
    await page.getByRole('button', { name: 'Excluir projeto' }).click();
    await expect(page.getByText('Nenhum projeto ainda')).toBeVisible();
  });

  test('cobrança mostra o saldo lançado pela plataforma', async ({ page, request }) => {
    const customer = await createCustomer(page, 'Loja do Fábio');
    const admin = await createPlatformAdmin();
    await apiLogin(request, admin);
    const top = await request.post(`/api/v1/platform/companies/${customer.tenantId}/wallet`, {
      data: { amountMillis: 50_000, note: 'PIX recebido', kind: 'topup' },
    });
    expect(top.status()).toBe(200);
    await page.goto('/app/cobranca');
    await expect(page.getByText('R$ 50,00').filter({ visible: true }).first()).toBeVisible();
    await expect(page.getByText('PIX recebido').filter({ visible: true }).first()).toBeVisible();
  });
});
