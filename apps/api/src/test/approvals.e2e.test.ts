import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CustomerAccount, createHarness, type Harness } from './harness';

let h: Harness;
let ana: CustomerAccount;
let adminCookie: string;

beforeAll(async () => {
  h = await createHarness();
  ana = await h.signupCustomer({ company: 'Loja da Ana' });
  adminCookie = await h.login(await h.createUser('owner'));
});
afterAll(async () => {
  await h?.close();
});

const call = (method: 'GET' | 'POST' | 'PUT', url: string, cookie: string, payload?: unknown) =>
  h.app.inject({ method, url: `/api/v1${url}`, headers: { cookie }, payload: payload as object });

// CNPJ válido de exemplo (dígitos verificadores corretos)
const profile = {
  legalName: 'Ana Souza Comércio Ltda',
  cnpj: '11.222.333/0001-81',
  website: 'lojadaana.com.br',
  segment: 'Moda',
  contactsOrigin: 'Clientes que compraram na loja virtual e aceitaram receber ofertas no checkout',
  monthlyVolume: '10k-100k',
};

const startAny = (cookie: string) =>
  call('POST', `/tenants/${ana.tenantId}/campaigns/${randomUUID()}/start`, cookie);

describe('aprovação antes do primeiro disparo', () => {
  it('empresa em rascunho não dispara (nem chamando a API direto)', async () => {
    const res = await startAny(ana.cookie);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'tenant_not_approved' });
  });

  it('valida o CNPJ e os campos do perfil', async () => {
    const bad = await call('PUT', `/tenants/${ana.tenantId}/profile`, ana.cookie, {
      ...profile,
      cnpj: '11.222.333/0001-00',
    });
    expect(bad.statusCode).toBe(400);
  });

  it('cliente envia o perfil → em análise', async () => {
    const res = await call('PUT', `/tenants/${ana.tenantId}/profile`, ana.cookie, profile);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      approvalStatus: 'submitted',
      cnpj: '11222333000181',
      website: 'https://lojadaana.com.br',
    });
    expect((await startAny(ana.cookie)).json()).toMatchObject({ code: 'tenant_not_approved' });
  });

  it('cliente não aprova a própria empresa', async () => {
    const res = await call('POST', `/platform/approvals/${ana.tenantId}/approve`, ana.cookie, {});
    expect(res.statusCode).toBe(403);
  });

  it('admin vê a fila e recusa com motivo obrigatório', async () => {
    const queue = await call('GET', '/platform/approvals?status=submitted', adminCookie);
    expect(queue.json().data.map((t: { id: string }) => t.id)).toContain(ana.tenantId);
    const noNote = await call(
      'POST',
      `/platform/approvals/${ana.tenantId}/reject`,
      adminCookie,
      {},
    );
    expect(noNote.statusCode).toBe(400);
    const rej = await call('POST', `/platform/approvals/${ana.tenantId}/reject`, adminCookie, {
      note: 'Explique melhor de onde vieram os contatos',
    });
    expect(rej.json()).toMatchObject({ approvalStatus: 'rejected' });
    const [mail] =
      await h.admin`select subject, body_text from email_outbox where to_email = ${ana.email} order by created_at desc limit 1`;
    expect(mail?.subject).toBe('Precisamos de um ajuste no seu cadastro');
    expect(mail?.body_text).toContain('Explique melhor de onde vieram os contatos');
  });

  it('recusada pode reenviar; aprovada libera o disparo e avisa por e-mail', async () => {
    const again = await call('PUT', `/tenants/${ana.tenantId}/profile`, ana.cookie, {
      ...profile,
      contactsOrigin: 'Formulário de cadastro no site com caixa de consentimento para WhatsApp',
    });
    expect(again.json()).toMatchObject({ approvalStatus: 'submitted' });
    const ok = await call('POST', `/platform/approvals/${ana.tenantId}/approve`, adminCookie, {});
    expect(ok.json()).toMatchObject({ approvalStatus: 'approved' });
    // agora o bloqueio é outro: a campanha não existe (passou do portão de aprovação)
    const res = await startAny(ana.cookie);
    expect(res.json().code).not.toBe('tenant_not_approved');
    const [t] = await h.admin`select status, approved_by from tenants where id = ${ana.tenantId}`;
    expect(t?.status).toBe('active');
    expect(t?.approved_by).not.toBeNull();
    const [mail] =
      await h.admin`select subject from email_outbox where to_email = ${ana.email} order by created_at desc limit 1`;
    expect(mail?.subject).toBe('Sua empresa foi aprovada na Vendra');
    const audits =
      await h.admin`select action from audit_logs where tenant_id = ${ana.tenantId} order by created_at`;
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['company.submitted', 'company.rejected', 'company.approved']),
    );
  });

  it('editar o perfil depois de aprovada não tira a aprovação', async () => {
    const res = await call('PUT', `/tenants/${ana.tenantId}/profile`, ana.cookie, {
      ...profile,
      segment: 'Moda feminina',
    });
    expect(res.json()).toMatchObject({ approvalStatus: 'approved', segment: 'Moda feminina' });
  });

  it('CNPJ de outra conta é recusado', async () => {
    const bia = await h.signupCustomer({ company: 'Loja da Bia' });
    const res = await call('PUT', `/tenants/${bia.tenantId}/profile`, bia.cookie, profile);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ code: 'cnpj_taken' });
  });

  it('empresas antigas (antes do SaaS) continuam aprovadas', async () => {
    const created = await call('POST', '/tenants', adminCookie, { name: 'Cliente antigo' });
    const [t] = await h.admin`select approval_status from tenants where id = ${created.json().id}`;
    expect(t?.approval_status).toBe('approved');
  });
});
