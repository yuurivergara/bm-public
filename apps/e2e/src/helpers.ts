import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { encryptSecret, LocalKeyProvider } from '@bm/shared';
import { expect, type Page, type TestInfo } from '@playwright/test';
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
