import { expect, test } from '@playwright/test';
import { db, expectNoHorizontalOverflow, shot } from '../src/helpers';

test.describe('landing page', () => {
  test('carrega, sem rolagem horizontal, com o CTA levando ao cadastro', async ({ page }, info) => {
    await page.goto('/');
    await expect(page).toHaveTitle(/Vendra/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'sem medo de perder o número',
    );
    // a cena do hero começa no nível 2 mil e anda sozinha
    await expect(page.locator('.ramp-caption-value')).toHaveText('2 mil');
    await expect(page.locator('.ramp-caption-value')).not.toHaveText('2 mil', { timeout: 6000 });
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'lp-hero');

    const cta = page.getByRole('link', { name: 'Criar minha conta' }).first();
    await expect(cta).toHaveAttribute('href', '/app/cadastro');
    expect(await page.locator('img:not([alt])').count()).toBe(0);
    // SEO: descrição e Open Graph pré-renderizados
    await expect(page.locator('meta[name="description"]')).toHaveAttribute(
      'content',
      /API oficial/,
    );
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /Vendra/);
  });

  test('página inteira, tabela comparativa e perguntas', async ({ page }, info) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'API oficial ou ferramenta não oficial?' }),
    ).toBeVisible();
    const question = page.getByText('Vocês pedem a senha do meu Facebook?');
    await question.click();
    await expect(
      page.getByText('Nunca. A conexão é feita numa janela da própria Meta'),
    ).toBeVisible();
    // sem plano cadastrado: convite para falar com a gente
    await expect(page.getByText('Estamos fechando os valores')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'lp-inteira');
    await page.screenshot({ path: `prints/lp-pagina-${info.project.name}.png`, fullPage: true });
  });

  test('planos cadastrados aparecem com preço', async ({ page }, info) => {
    const sql = db();
    try {
      await sql`insert into plans (code, name, description, price_millis, message_price_millis, ai_credits_monthly, limits, sort_order)
        values ('e2e-start', 'Start', 'Para começar a disparar', 197000, 85, 500, ${sql.json({ numbers: 2, users: 3 })}, 1),
               ('e2e-pro', 'Pro', 'Para operação com equipe', 497000, 70, 2000, ${sql.json({ numbers: 5, users: 10 })}, 2)
        on conflict (code) do nothing`;
      await page.goto('/#planos');
      const plans = page.locator('.plan');
      await expect(plans).toHaveCount(2);
      await expect(plans.first()).toContainText('R$ 197,00');
      await expect(plans.first()).toContainText('R$ 0,085 por mensagem enviada');
      await expect(plans.first()).toContainText('Até 2 números de WhatsApp');
      await expect(plans.first().getByRole('link')).toHaveAttribute(
        'href',
        '/app/cadastro?plano=e2e-start',
      );
      await plans.first().scrollIntoViewIfNeeded();
      await expectNoHorizontalOverflow(page);
      await shot(page, info, 'lp-planos');
    } finally {
      await sql`delete from plans where code like 'e2e-%'`;
      await sql.end();
    }
  });

  test('termos e privacidade', async ({ page }, info) => {
    await page.goto('/privacidade');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Política de privacidade');
    await expect(page.getByText('LGPD')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'lp-privacidade');
    await page.getByRole('link', { name: 'Termos de uso' }).click();
    await expect(page).toHaveURL(/\/termos$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Termos de uso');
  });

  test('com movimento reduzido a cena mostra o estado final, parada', async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(test.info().project.use.baseURL ?? '/');
    await expect(page.locator('.ramp-caption-value')).toHaveText('Ilimitado');
    await ctx.close();
  });
});
