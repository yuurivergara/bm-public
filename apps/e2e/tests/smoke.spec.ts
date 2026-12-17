import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, shot } from '../src/helpers';

test('API responde e o painel carrega sem rolagem horizontal', async ({ page, request }, info) => {
  const health = await request.get('/healthz');
  expect(health.status()).toBe(200);
  await page.goto('/app/');
  await expect(page).toHaveURL(/\/app\/login/);
  await expect(page.getByRole('button', { name: /entrar|continuar/i })).toBeVisible();
  await expect(page.locator('body')).not.toBeEmpty();
  await expectNoHorizontalOverflow(page);
  await shot(page, info, 'smoke');
});
