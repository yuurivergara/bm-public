import { authenticator } from 'otplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness, PASSWORD } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => {
  await h?.close();
});

const post = (url: string, payload: unknown, cookie?: string) =>
  h.app.inject({
    method: 'POST',
    url: `/api/v1${url}`,
    payload: payload as object,
    headers: cookie ? { cookie } : {},
  });

const signup = (email: string, company = 'Loja da Ana') =>
  post('/auth/signup', { name: 'Ana Souza', email, password: PASSWORD, companyName: company });

describe('cadastro self-service', () => {
  it('cria conta, empresa em rascunho e dono; entra depois de confirmar o e-mail', async () => {
    const acc = await h.signupCustomer({ email: 'ana@lojadaana.com.br', company: 'Loja da Ana' });
    const me = await h.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: acc.cookie },
    });
    expect(me.statusCode).toBe(200);
    const [tenant] =
      await h.admin`select name, approval_status from tenants where id = ${acc.tenantId}`;
    expect(tenant).toEqual({ name: 'Loja da Ana', approval_status: 'draft' });
    const [member] = await h.admin`select role from tenant_members where user_id = ${acc.id}`;
    expect(member?.role).toBe('owner');
    const [sub] = await h.admin`select status from subscriptions where tenant_id = ${acc.tenantId}`;
    expect(sub?.status).toBe('trial');
    const [user] = await h.admin`select kind, role from users where id = ${acc.id}`;
    expect(user).toEqual({ kind: 'customer', role: 'viewer' });
    const [audit] =
      await h.admin`select action from audit_logs where tenant_id = ${acc.tenantId} and action = 'account.signup'`;
    expect(audit).toBeDefined();
  });

  it('não entra antes de confirmar o e-mail', async () => {
    expect((await signup('bia@exemplo.com')).statusCode).toBe(202);
    const login = await post('/auth/login', { email: 'bia@exemplo.com', password: PASSWORD });
    expect(login.statusCode).toBe(403);
    expect(login.json()).toMatchObject({ code: 'email_not_verified' });
  });

  it('e-mail repetido (maiúsculas diferentes) responde igual e não cria outra conta', async () => {
    await h.signupCustomer({ email: 'caio@exemplo.com' });
    const again = await signup('CAIO@Exemplo.com', 'Outra');
    expect(again.statusCode).toBe(202);
    expect(again.json()).toEqual({ ok: true });
    const rows =
      await h.admin`select count(*)::int as n from users where email = 'caio@exemplo.com'`;
    expect(rows[0]?.n).toBe(1);
    const [mail] =
      await h.admin`select subject from email_outbox where to_email = 'caio@exemplo.com' order by created_at desc limit 1`;
    expect(mail?.subject).toBe('Você já tem uma conta na Vendra');
  });

  it('código errado conta tentativa; depois de 5 o código expira', async () => {
    await signup('duda@exemplo.com');
    const code = await h.lastEmailCode('duda@exemplo.com');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await post('/auth/verify-email', { email: 'duda@exemplo.com', code: wrong });
      expect(r.json()).toMatchObject({ code: 'invalid_code' });
    }
    const right = await post('/auth/verify-email', { email: 'duda@exemplo.com', code });
    expect(right.statusCode).toBe(400);
    expect(right.json()).toMatchObject({ code: 'code_expired' });
    // reenviar gera um código novo que funciona
    expect(
      (await post('/auth/verify-email/resend', { email: 'duda@exemplo.com' })).statusCode,
    ).toBe(202);
    const fresh = await h.lastEmailCode('duda@exemplo.com');
    expect(
      (await post('/auth/verify-email', { email: 'duda@exemplo.com', code: fresh })).statusCode,
    ).toBe(200);
  });

  it('código expirado não vale', async () => {
    await signup('edu@exemplo.com');
    const code = await h.lastEmailCode('edu@exemplo.com');
    await h.admin`update email_tokens set expires_at = now() - interval '1 minute'
      where user_id = (select id from users where email = 'edu@exemplo.com')`;
    const r = await post('/auth/verify-email', { email: 'edu@exemplo.com', code });
    expect(r.json()).toMatchObject({ code: 'code_expired' });
  });

  it('código usado não vale de novo', async () => {
    await signup('fabi@exemplo.com');
    const code = await h.lastEmailCode('fabi@exemplo.com');
    expect((await post('/auth/verify-email', { email: 'fabi@exemplo.com', code })).statusCode).toBe(
      200,
    );
    const again = await post('/auth/verify-email', { email: 'fabi@exemplo.com', code });
    expect(again.json()).toMatchObject({ code: 'code_expired' });
  });

  it('valida entrada (senha curta, e-mail inválido)', async () => {
    const r = await post('/auth/signup', {
      name: 'X',
      email: 'nao-e-email',
      password: '123',
      companyName: 'Y',
    });
    expect(r.statusCode).toBe(400);
  });
});

describe('troca de senha', () => {
  it('troca com o código do e-mail e derruba as sessões abertas', async () => {
    const acc = await h.signupCustomer({ email: 'gil@exemplo.com' });
    expect((await post('/auth/password/forgot', { email: 'gil@exemplo.com' })).statusCode).toBe(
      202,
    );
    const code = await h.lastEmailCode('gil@exemplo.com');
    const novaSenha = 'outra-senha-bem-grande-456';
    const reset = await post('/auth/password/reset', {
      email: 'gil@exemplo.com',
      code,
      password: novaSenha,
    });
    expect(reset.statusCode).toBe(200);
    const me = await h.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: acc.cookie },
    });
    expect(me.statusCode).toBe(401);
    await h.admin`update users set totp_last_used_step = null where id = ${acc.id}`;
    const step1 = await post('/auth/login', { email: 'gil@exemplo.com', password: novaSenha });
    expect(step1.statusCode).toBe(200);
    const step2 = await post('/auth/totp', {
      challengeToken: step1.json().challengeToken,
      code: authenticator.generate(acc.secret),
    });
    expect(step2.statusCode).toBe(200);
  });

  it('e-mail desconhecido responde igual e não envia nada', async () => {
    const r = await post('/auth/password/forgot', { email: 'ninguem@exemplo.com' });
    expect(r.statusCode).toBe(202);
    const rows =
      await h.admin`select count(*)::int as n from email_outbox where to_email = 'ninguem@exemplo.com'`;
    expect(rows[0]?.n).toBe(0);
  });
});
