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

export interface DispatchSeed {
  phones: { id: string; display: string }[];
  templates: { a: string; b: string; cupom: string };
  listId: string;
  listName: string;
}

const uid = () => Math.random().toString(16).slice(2, 10);

/**
 * Prepara uma empresa para disparar (sem a Meta): aprovada, com plano, saldo, conexão ativa,
 * dois números conectados na mesma conta, dois modelos aprovados e uma lista com `size` contatos.
 */
export async function seedDispatch(tenantId: string, size = 40): Promise<DispatchSeed> {
  const s = db();
  const keys = new LocalKeyProvider(process.env.E2E_MASTER_KEY as string);
  const token = await encryptSecret('token-e2e-sem-meta', keys);
  await s`update tenants set approval_status = 'approved' where id = ${tenantId}`;
  const [plan] = await s`insert into plans (code, name, message_price_millis, limits, public)
    values (${`e2e-disparo-${uid()}`}, 'Plano E2E', 85, '{}', false) returning id`;
  await s`insert into subscriptions (tenant_id, plan_id, status) values (${tenantId}, ${plan?.id}, 'active')
    on conflict (tenant_id) do update set plan_id = excluded.plan_id, status = 'active'`;
  await s`insert into wallet_ledger (tenant_id, kind, amount_millis, note)
    values (${tenantId}, 'topup', 50000, 'Saldo do teste')`;
  const [conn] =
    await s`insert into meta_connections (tenant_id, kind, method, access_token_enc, key_id, token_last4)
    values (${tenantId}, 'system_user', 'manual', ${token}, 'local', 'e2e0') returning id`;
  const [bp] =
    await s`insert into business_portfolios (tenant_id, meta_business_id, name, verification_status, messaging_limit_tier, messaging_limit_value)
    values (${tenantId}, ${`bp-${uid()}`}, 'Loja E2E', 'not_verified', 'TIER_250', 250) returning id`;
  const [waba] =
    await s`insert into whatsapp_accounts (tenant_id, portfolio_id, connection_id, meta_waba_id, name)
    values (${tenantId}, ${bp?.id}, ${conn?.id}, ${`waba-${uid()}`}, 'Conta principal') returning id`;
  const phones: { id: string; display: string }[] = [];
  // e164 sorteado (o índice de número ativo é global e os testes rodam em paralelo)
  for (const display of ['+55 11 93000-1001', '+55 11 93000-1002']) {
    const [p] =
      await s`insert into phone_numbers (tenant_id, waba_id, meta_phone_number_id, phone_e164, display_phone_number, verified_name, status, quality_rating)
      values (${tenantId}, ${waba?.id}, ${`pn-${uid()}`}, ${`+55119${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`}, ${display}, 'Loja E2E', 'connected', 'GREEN') returning id`;
    phones.push({ id: p?.id as string, display });
  }
  const tpl = async (
    name: string,
    text: string,
    extra: { header?: object; buttons?: object[] } = {},
  ) => {
    const components = [
      ...(extra.header ? [extra.header] : []),
      { type: 'BODY', text, example: { body_text: [['Ana']] } },
      {
        type: 'BUTTONS',
        buttons: [...(extra.buttons ?? []), { type: 'QUICK_REPLY', text: 'Não quero receber' }],
      },
    ];
    const [t] =
      await s`insert into message_templates (tenant_id, waba_id, meta_template_id, name, language, category, status, components)
      values (${tenantId}, ${waba?.id}, ${`tpl-${uid()}`}, ${name}, 'pt_BR', 'MARKETING', 'APPROVED',
        ${s.json(components as unknown as postgres.JSONValue)}) returning id`;
    return t?.id as string;
  };
  const a = await tpl(
    'oferta_natal',
    'Oi, {{1}}! O Natal chegou com 20% de desconto na loja toda.',
  );
  const b = await tpl('oferta_natal_curta', '{{1}}, 20% de desconto só até domingo. Aproveite!');
  const cupom = await tpl(
    'cupom_natal',
    'Oi, {{1}}! Seu cupom de Natal chegou. Vale até domingo.',
    {
      header: { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['4::e2e'] } },
      buttons: [
        { type: 'COPY_CODE', text: 'Copiar código', example: 'NATAL20' },
        {
          type: 'URL',
          text: 'Ver produto',
          url: 'https://loja.exemplo.com/p/{{1}}',
          example: ['tenis'],
        },
      ],
    },
  );
  const listName = 'Clientes de dezembro';
  const [list] =
    await s`insert into contact_lists (tenant_id, name) values (${tenantId}, ${listName}) returning id`;
  await s`
    with c as (
      insert into contacts (tenant_id, phone_e164, phone_hash, name)
      select ${tenantId}, '+55119' || lpad((40000000 + g)::text, 8, '0'), gen_random_bytes(32),
             (array['Ana','Bruno','Carla','Diego','Elisa','Fábio','Gabi','Hugo'])[1 + g % 8]
        from generate_series(1, ${size}) g
      returning id)
    insert into contact_list_members (list_id, contact_id, tenant_id)
    select ${list?.id}, id, ${tenantId} from c`;
  await s`update contact_lists set size = ${size} where id = ${list?.id}`;
  return { phones, templates: { a, b, cupom }, listId: list?.id as string, listName };
}
