import { expect, test } from '@playwright/test';
import {
  createCustomer,
  expectNoHorizontalOverflow,
  seedDispatch,
  seedInbox,
  shot,
} from '../src/helpers';

test.describe('caixa de entrada (F2)', () => {
  test('lista, conversa, nota interna e atribuir a si', async ({ page }, info) => {
    const c = await createCustomer(page, 'Loja da Caixa');
    const seed = await seedDispatch(c.tenantId, 3);
    const ids = await seedInbox(c.tenantId, seed);
    await page.goto('/app/conversas');

    const list = page.getByRole('link', { name: /Marina Alves/ });
    await expect(list).toBeVisible();
    await expect(page.getByRole('link', { name: /Rafael Souza/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Joana Prado/ })).toHaveCount(0);
    // selo de não lidas no menu
    await expect(
      page.locator('a:visible', { hasText: 'não lidas' }).filter({ hasText: 'Conversas' }).first(),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'conversas-lista');

    await list.click();
    await expect(page).toHaveURL(new RegExp(`/app/conversas/${ids.marina}$`));
    const thread = page.getByRole('region', { name: 'Conversa com Marina Alves' });
    await expect(thread.getByText('Resposta ao disparo “Natal: 20% na loja toda”')).toBeVisible();
    await expect(thread.getByText(/Cliente recorrente/)).toBeVisible();
    await expect(thread.getByRole('img', { name: 'Esse aqui no 38' })).toBeVisible();
    await expect(thread.getByText('Abrir no mapa')).toBeVisible();
    await expect(thread.getByText(/^Janela aberta: responde até/)).toBeVisible();

    await thread.getByRole('button', { name: 'Pegar para mim' }).click();
    await expect(thread.getByText('Com você')).toBeVisible();

    await thread.getByRole('tab', { name: 'Nota interna' }).click();
    await thread.getByLabel('Nota interna', { exact: true }).fill('Separar o 38 azul no estoque');
    await thread.getByRole('button', { name: 'Salvar nota' }).click();
    await expect(thread.getByText('Separar o 38 azul no estoque')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'conversas-conversa');

    // filtros
    if (info.project.name !== 'desktop') {
      await page.getByRole('link', { name: 'Voltar para as conversas' }).click();
    }
    await page.getByRole('tab', { name: 'Minhas' }).click();
    await expect(page.getByRole('link', { name: /Marina Alves/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Rafael Souza/ })).toHaveCount(0);
    await page.getByRole('tab', { name: 'Encerradas' }).click();
    await expect(page.getByRole('link', { name: /Joana Prado/ })).toBeVisible();
    await page.getByRole('tab', { name: 'Todas' }).click();
    await page.getByLabel('Buscar conversa').fill('rafael');
    await expect(page.getByRole('link', { name: /Rafael Souza/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Marina Alves/ })).toHaveCount(0);
  });

  test('janela fechada pede modelo; respostas rápidas com "/"', async ({ page }, info) => {
    const c = await createCustomer(page, 'Loja do Atendimento');
    const seed = await seedDispatch(c.tenantId, 3);
    const ids = await seedInbox(c.tenantId, seed);

    await page.goto(`/app/conversas/${ids.rafael}`);
    const thread = page.getByRole('region', { name: 'Conversa com Rafael Souza' });
    await expect(thread.getByText('Janela fechada: envie um modelo')).toBeVisible();
    await thread.getByLabel('Modelo').selectOption({ label: 'oferta_natal' });
    await expect(thread.getByLabel('Variável {{1}}')).toHaveValue('Rafael');
    await expect(
      thread.getByText('Oi, Rafael! O Natal chegou com 20% de desconto na loja toda.'),
    ).toBeVisible();
    await expect(thread.getByRole('button', { name: 'Enviar modelo' })).toBeEnabled();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'conversas-janela-fechada');

    // respostas rápidas: cria e usa
    await page.goto(`/app/conversas/${ids.marina}`);
    if (info.project.name !== 'desktop') {
      await page.getByRole('link', { name: 'Voltar para as conversas' }).click();
    }
    await page.getByRole('button', { name: 'Respostas rápidas' }).click();
    const dialog = page.getByRole('dialog', { name: 'Respostas rápidas' });
    await dialog.getByLabel('Atalho').fill('pix');
    await dialog
      .getByLabel('Texto')
      .fill('Nossa chave Pix é o CNPJ 12.345.678/0001-90. Envie o comprovante aqui.');
    await dialog.getByRole('button', { name: 'Criar resposta' }).click();
    await expect(dialog.getByText('/pix')).toBeVisible();
    await dialog.getByRole('button', { name: 'Fechar' }).click();

    await page.goto(`/app/conversas/${ids.marina}`);
    const t2 = page.getByRole('region', { name: 'Conversa com Marina Alves' });
    await t2.getByLabel('Mensagem', { exact: true }).fill('/pi');
    await expect(t2.getByRole('list', { name: 'Respostas rápidas' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'conversas-respostas-rapidas');
    await t2.getByRole('button', { name: /\/pix/ }).click();
    await expect(t2.getByLabel('Mensagem', { exact: true })).toHaveValue(/Nossa chave Pix/);
  });
});
