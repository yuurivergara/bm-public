import { expect, type Page, test } from '@playwright/test';
import { authenticator } from 'otplib';
import {
  createPlatformAdmin,
  db,
  expectNoHorizontalOverflow,
  loginAs,
  PASSWORD,
  shot,
} from '../src/helpers';

const uniqueEmail = (tag: string) =>
  `${tag}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}@exemplo.com`;

async function lastCode(email: string, subject: RegExp): Promise<string> {
  for (let i = 0; i < 20; i++) {
    const [row] = await db()`
      select subject, body_text from email_outbox where to_email = ${email}
      order by created_at desc limit 1`;
    if (row && subject.test(row.subject as string)) {
      const m = /\b(\d{6})\b/.exec(row.body_text as string);
      if (m?.[1]) return m[1];
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`nenhum código para ${email}`);
}

/** Segredo do TOTP mostrado em "Digite a chave" (o mesmo do QR). */
async function totpSecret(page: Page): Promise<string> {
  await page.getByText('Não consegue escanear? Digite a chave').click();
  const raw = (await page.locator('details p').textContent()) ?? '';
  return raw.replace(/\s+/g, '');
}

test.describe('acesso do cliente', () => {
  test('cadastro → confirmação do e-mail → autenticador → painel do cliente', async ({
    page,
  }, info) => {
    const email = uniqueEmail('cliente');
    await page.goto('/app/cadastro');
    await expect(page.getByRole('heading', { name: 'Criar sua conta' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'cadastro');

    await page.getByLabel('Seu nome').fill('Ana Souza');
    await page.getByLabel('Nome da empresa').fill('Loja da Ana');
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Senha', { exact: true }).fill('curta');
    await page.getByRole('button', { name: 'Criar conta' }).click();
    await expect(page.getByText('Use pelo menos 12 caracteres.')).toBeVisible();
    await page.getByLabel('Senha', { exact: true }).fill(PASSWORD);
    await page.getByRole('button', { name: 'Criar conta' }).click();
    await expect(page.getByText('aceite os termos de uso')).toBeVisible();
    await page.getByLabel(/Li e aceito/).check();
    await page.getByRole('button', { name: 'Criar conta' }).click();

    await expect(page).toHaveURL(/\/app\/verificar-email\?email=/);
    await expect(page.getByRole('heading', { name: 'Confirme seu e-mail' })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'verificar-email');
    await page.getByLabel('Código do e-mail').fill('000000');
    await page.getByRole('button', { name: 'Confirmar e-mail' }).click();
    await expect(page.getByText('Código inválido')).toBeVisible();
    await page.getByLabel('Código do e-mail').fill(await lastCode(email, /Confirme|código/i));
    await page.getByRole('button', { name: 'Confirmar e-mail' }).click();

    await expect(page).toHaveURL(/\/app\/login$/);
    await expect(page.getByText('E-mail confirmado.')).toBeVisible();
    await expect(page.getByLabel('E-mail')).toHaveValue(email);
    await page.getByLabel('Senha').fill(PASSWORD);
    await page.getByRole('button', { name: 'Continuar' }).click();

    await expect(page.getByRole('heading', { name: 'Proteja sua conta' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'QR code para o app autenticador' })).toBeVisible();
    const secret = await totpSecret(page);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'autenticador');
    await page.getByLabel('Código de 6 números').fill(authenticator.generate(secret));
    await page.getByRole('button', { name: 'Entrar' }).click();

    await expect(page).toHaveURL(/\/app\/inicio$/);
    await expect(page.getByRole('heading', { name: 'Olá, Ana.' })).toBeVisible();
    await expect(page.getByRole('main').getByText('Cadastro incompleto')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'painel-cliente');

    // cliente não entra na área da plataforma
    await page.goto('/app/admin/clientes');
    await expect(page).toHaveURL(/\/app\/inicio$/);
  });

  test('login sem confirmar o e-mail leva à confirmação', async ({ page }) => {
    const email = uniqueEmail('pendente');
    const res = await page.request.post('/api/v1/auth/signup', {
      data: { name: 'Bia', email, password: PASSWORD, companyName: 'Loja da Bia' },
    });
    expect(res.status()).toBe(202);
    await page.goto('/app/login');
    await page.getByLabel('E-mail').fill(email);
    await page.getByLabel('Senha').fill(PASSWORD);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page).toHaveURL(/\/app\/verificar-email/);
    await expect(page.getByText('Falta confirmar seu e-mail')).toBeVisible();
  });

  test('esqueci a senha → código → senha nova → login', async ({ page }, info) => {
    const admin = await createPlatformAdmin();
    await page.goto('/app/login');
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'login');
    await page.getByLabel('E-mail').fill(admin.email);
    await page.getByRole('link', { name: 'Esqueci minha senha' }).click();
    await expect(page.getByLabel('E-mail')).toHaveValue(admin.email);
    await page.getByRole('button', { name: 'Enviar código' }).click();
    await expect(page).toHaveURL(/\/app\/redefinir-senha/);
    const novaSenha = 'outra-senha-bem-longa-456';
    await page.getByLabel('Código do e-mail').fill(await lastCode(admin.email, /senha/i));
    await page.getByLabel('Senha nova', { exact: true }).fill(novaSenha);
    await page.getByLabel('Repita a senha nova').fill('diferente-da-outra-789');
    await page.getByRole('button', { name: 'Trocar senha' }).click();
    await expect(page.getByText('As duas senhas não são iguais.')).toBeVisible();
    await page.getByLabel('Repita a senha nova').fill(novaSenha);
    await expectNoHorizontalOverflow(page);
    await shot(page, info, 'redefinir-senha');
    await page.getByRole('button', { name: 'Trocar senha' }).click();
    await expect(page.getByText('Senha trocada.')).toBeVisible();
    await page.getByLabel('Senha').fill(novaSenha);
    await page.getByRole('button', { name: 'Continuar' }).click();
    await expect(page.getByRole('heading', { name: 'Código do autenticador' })).toBeVisible();
  });
});

test.describe('casca do painel', () => {
  test('equipe da plataforma cai na área admin; endereço antigo redireciona', async ({
    page,
  }, info) => {
    const admin = await createPlatformAdmin();
    await loginAs(page, admin);
    await page.goto('/app/');
    await expect(page).toHaveURL(/\/app\/admin\/clientes$/);
    await page.goto('/clientes');
    await expect(page).toHaveURL(/\/app\/admin\/clientes$/);
    await expectNoHorizontalOverflow(page);
    const mobile = (page.viewportSize()?.width ?? 1440) < 1024;
    if (mobile) {
      // barra inferior + gaveta
      const atalhos = page.getByRole('navigation', { name: 'Atalhos' });
      await expect(atalhos.getByRole('link', { name: 'Disparos' })).toBeVisible();
      await atalhos.getByRole('button', { name: 'Mais' }).click();
      const gaveta = page.getByRole('dialog', { name: 'Menu' });
      await expect(gaveta.getByRole('link', { name: 'Usuários' })).toBeVisible();
      await shot(page, info, 'painel-gaveta');
      await page.keyboard.press('Escape');
      await expect(gaveta).toBeHidden();
    } else {
      await page.getByRole('button', { name: 'Recolher menu' }).click();
      await expect(page.getByRole('button', { name: 'Expandir menu' })).toBeVisible();
      await shot(page, info, 'painel-recolhido');
      await page.reload();
      await expect(page.getByRole('button', { name: 'Expandir menu' })).toBeVisible();
      await page.getByRole('button', { name: 'Expandir menu' }).click();
    }
    await shot(page, info, 'painel-admin');
  });
});
