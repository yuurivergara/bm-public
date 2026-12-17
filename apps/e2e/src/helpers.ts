import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { encryptSecret, LocalKeyProvider } from '@bm/shared';
import { type APIRequestContext, expect, type Page, type TestInfo } from '@playwright/test';
import { authenticator } from 'otplib';
import postgres from 'postgres';

export const VIEWPORTS = {
  mobile: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1440, height: 900 },
} as const;

export const PASSWORD = 'senha-muito-segura-e2e-123';
export const PRINTS_DIR = join(__dirname, '../prints');

let sql: postgres.Sql | undefined;
/** Conexão de dono do banco de teste (lê o outbox de e-mail, aprova empresas etc.). */
export function db(): postgres.Sql {
  sql ??= postgres(process.env.E2E_ADMIN_URL as string, { max: 2, onnotice: () => {} });
  return sql;
}

/** Falha se a página rola na horizontal (quebra de layout no celular). */
export async function expectNoHorizontalOverflow(page: Page) {
  const { scroll, client, culprit } = await page.evaluate(() => {
    const el = document.documentElement;
    let culprit = '';
    for (const n of Array.from(document.body.querySelectorAll('*'))) {
      const r = n.getBoundingClientRect();
      if (r.right > el.clientWidth + 1 && r.width > 0) {
        culprit = `${n.tagName.toLowerCase()}.${(n as HTMLElement).className}`.slice(0, 120);
        break;
      }
    }
    return { scroll: el.scrollWidth, client: el.clientWidth, culprit };
  });
  expect(scroll, `rolagem horizontal (${culprit})`).toBeLessThanOrEqual(client + 1);
}

/** Print de página inteira em apps/e2e/prints/<nome>-<projeto>.png (vai para o acompanhamento). */
export async function shot(page: Page, info: TestInfo, name: string) {
  mkdirSync(PRINTS_DIR, { recursive: true });
  await page.evaluate(() => document.fonts?.ready);
  await page.screenshot({
    path: join(PRINTS_DIR, `${name}-${info.project.name}.png`),
    fullPage: true,
    animations: 'disabled',
  });
}

export interface TestUser {
  id: string;
  email: string;
  secret: string;
}

/** Cria um admin da plataforma direto no banco (TOTP já cadastrado). */
export async function createPlatformAdmin(
  email = `admin-${Date.now()}-${Math.random().toString(16).slice(2, 6)}@exemplo.com`,
): Promise<TestUser> {
  const { hashPassword } = await import('@bm/api/dist/auth/crypto.js');
  const secret = authenticator.generateSecret(20);
  const keys = new LocalKeyProvider(process.env.E2E_MASTER_KEY as string);
  const enc = await encryptSecret(secret, keys);
  const [row] = await db()`
    insert into users (email, name, role, password_hash, totp_secret_enc, totp_enrolled_at)
    values (${email}, 'Admin E2E', 'owner', ${await hashPassword(PASSWORD)}, ${enc}, now())
    returning id`;
  return { id: row?.id as string, email, secret };
}

/** Faz login pela API (senha + TOTP); o cookie fica no contexto do navegador da página. */
export async function loginAs(page: Page, user: TestUser) {
  await db()`update users set totp_last_used_step = null where id = ${user.id}`;
  const base = process.env.E2E_BASE_URL;
  const r1 = await page.request.post(`${base}/api/v1/auth/login`, {
    data: { email: user.email, password: PASSWORD },
  });
  expect(r1.status(), await r1.text()).toBe(200);
  const r2 = await page.request.post(`${base}/api/v1/auth/totp`, {
    data: {
      challengeToken: (await r1.json()).challengeToken,
      code: authenticator.generate(user.secret),
    },
  });
  expect(r2.status(), await r2.text()).toBe(200);
}

export interface TestCustomer extends TestUser {
  tenantId: string;
}

/** Login pela API num contexto de requisições (ex.: o admin agindo enquanto o cliente navega). */
export async function apiLogin(request: APIRequestContext, user: TestUser) {
  await db()`update users set totp_last_used_step = null where id = ${user.id}`;
  const base = process.env.E2E_BASE_URL;
  const r1 = await request.post(`${base}/api/v1/auth/login`, {
    data: { email: user.email, password: PASSWORD },
  });
  expect(r1.status(), await r1.text()).toBe(200);
  const r2 = await request.post(`${base}/api/v1/auth/totp`, {
    data: {
      challengeToken: (await r1.json()).challengeToken,
      code: authenticator.generate(user.secret),
    },
  });
  expect(r2.status(), await r2.text()).toBe(200);
}

/**
 * Cliente novo pelo caminho real (cadastro → código do e-mail → login → autenticador), com a
 * sessão no navegador da página.
 */
export async function createCustomer(page: Page, company = 'Loja E2E'): Promise<TestCustomer> {
  const base = process.env.E2E_BASE_URL;
  const email = `cliente-${Date.now()}-${Math.random().toString(16).slice(2, 6)}@exemplo.com`;
  const signup = await page.request.post(`${base}/api/v1/auth/signup`, {
    data: { name: 'Cliente E2E', email, password: PASSWORD, companyName: company },
  });
  expect(signup.status()).toBe(202);
  const [mail] = await db()`select body_text from email_outbox where to_email = ${email}
    order by created_at desc limit 1`;
  const code = /\b(\d{6})\b/.exec(String(mail?.body_text))?.[1];
  const verify = await page.request.post(`${base}/api/v1/auth/verify-email`, {
    data: { email, code },
  });
  expect(verify.status()).toBe(200);
  const r1 = await page.request.post(`${base}/api/v1/auth/login`, {
    data: { email, password: PASSWORD },
  });
  const body = await r1.json();
  const secret = new URL(body.otpauthUri).searchParams.get('secret') as string;
  const r2 = await page.request.post(`${base}/api/v1/auth/totp`, {
    data: { challengeToken: body.challengeToken, code: authenticator.generate(secret) },
  });
  expect(r2.status()).toBe(200);
  const [row] = await db()`select u.id, m.tenant_id from users u
    join tenant_members m on m.user_id = u.id where u.email = ${email}`;
  return { id: row?.id as string, email, secret, tenantId: row?.tenant_id as string };
}

/** CNPJ numérico válido e aleatório (cada teste precisa de um, o CNPJ é único por empresa). */
export function randomCnpj(): string {
  const base = Array.from({ length: 12 }, (_, i) =>
    i < 8 ? Math.floor(Math.random() * 10) : i === 11 ? 1 : 0,
  );
  const dv = (digits: number[]) => {
    let w = digits.length - 7;
    let sum = 0;
    for (const d of digits) {
      sum += d * w;
      w = w === 2 ? 9 : w - 1;
    }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = dv(base);
  const d2 = dv([...base, d1]);
  return [...base, d1, d2].join('');
}
