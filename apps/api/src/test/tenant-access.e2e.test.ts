import { randomUUID } from 'node:crypto';
import { canMember, PERMISSIONS, type Permission, PLATFORM_ONLY } from '@bm/shared';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { ModulesContainer } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CUSTOMER_ALLOWED, IS_PUBLIC, TENANT_PARAM } from '../auth/decorators';
import { SessionService } from '../auth/session.service';
import { type CustomerAccount, createHarness, type Harness } from './harness';

let h: Harness;
let ana: CustomerAccount;
let bia: CustomerAccount;
let adminCookie: string;

beforeAll(async () => {
  h = await createHarness();
  ana = await h.signupCustomer({ company: 'Loja da Ana' });
  bia = await h.signupCustomer({ company: 'Loja da Bia' });
  adminCookie = await h.login(await h.createUser('owner'));
});
afterAll(async () => {
  await h?.close();
});

interface Route {
  method: string;
  path: string;
  tenantParam: string;
  isPublic: boolean;
  customerAllowed: boolean;
}

/** Todas as rotas registradas nos controllers (lidas dos metadados do Nest). */
function allRoutes(): Route[] {
  const routes: Route[] = [];
  const modules = h.app.get(ModulesContainer);
  for (const mod of modules.values()) {
    for (const wrapper of mod.controllers.values()) {
      const ctrl = wrapper.metatype as (new (...a: unknown[]) => unknown) | null;
      if (!ctrl) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, ctrl) ?? '');
      const proto = ctrl.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(proto)) {
        const handler = proto[name];
        if (typeof handler !== 'function' || name === 'constructor') continue;
        const sub = Reflect.getMetadata(PATH_METADATA, handler);
        if (sub === undefined) continue;
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number];
        const meta = (key: string) =>
          Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, ctrl);
        routes.push({
          method: method as string,
          path: `/${[base, String(sub)].filter((p) => p && p !== '/').join('/')}`.replace(
            /\/+/g,
            '/',
          ),
          tenantParam: meta(TENANT_PARAM) ?? 'tenantId',
          isPublic: Boolean(meta(IS_PUBLIC)),
          customerAllowed: Boolean(meta(CUSTOMER_ALLOWED)),
        });
      }
    }
  }
  return routes;
}

const isWebhookOrHealth = (path: string) => /^\/(webhooks|healthz|readyz)/.test(path);
const url = (path: string) => (isWebhookOrHealth(path) ? path : `/api/v1${path}`);

function fill(route: Route, tenantId: string) {
  return route.path.replace(/:(\w+)/g, (_, p: string) =>
    p === route.tenantParam ? tenantId : randomUUID(),
  );
}

describe('isolamento entre clientes', () => {
  it('a lista de rotas foi lida (sanidade do próprio teste)', () => {
    const routes = allRoutes();
    expect(routes.length).toBeGreaterThan(40);
    expect(routes.some((r) => r.path === '/tenants/:tenantId/campaigns')).toBe(true);
  });

  it('cliente recebe 403 em TODA rota da empresa de outro cliente', async () => {
    const tenantRoutes = allRoutes().filter(
      (r) => !r.isPublic && r.path.includes(`:${r.tenantParam}`),
    );
    expect(tenantRoutes.length).toBeGreaterThan(30);
    const leaks: string[] = [];
    for (const r of tenantRoutes) {
      const res = await h.app.inject({
        method: r.method as 'GET',
        url: url(fill(r, bia.tenantId)),
        headers: { cookie: ana.cookie },
        payload: r.method === 'GET' || r.method === 'DELETE' ? undefined : {},
      });
      if (res.statusCode !== 403) leaks.push(`${r.method} ${r.path} → ${res.statusCode}`);
    }
    expect(leaks).toEqual([]);
  });

  it('cliente recebe 403 em toda rota global da plataforma', async () => {
    const globals = allRoutes().filter(
      (r) => !r.isPublic && !r.customerAllowed && !r.path.includes(`:${r.tenantParam}`),
    );
    expect(globals.length).toBeGreaterThan(5);
    const leaks: string[] = [];
    for (const r of globals) {
      const res = await h.app.inject({
        method: r.method as 'GET',
        url: url(fill(r, ana.tenantId)),
        headers: { cookie: ana.cookie },
        payload: r.method === 'GET' || r.method === 'DELETE' ? undefined : {},
      });
      if (res.statusCode !== 403) leaks.push(`${r.method} ${r.path} → ${res.statusCode}`);
    }
    expect(leaks).toEqual([]);
  });

  it('cliente acessa a própria empresa', async () => {
    const own = await h.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${ana.tenantId}/campaigns`,
      headers: { cookie: ana.cookie },
    });
    expect(own.statusCode).toBe(200);
    const tenant = await h.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${ana.tenantId}`,
      headers: { cookie: ana.cookie },
    });
    expect(tenant.statusCode).toBe(200);
    expect(tenant.json()).toMatchObject({ name: 'Loja da Ana' });
  });

  it('admin da plataforma continua acessando qualquer empresa', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${bia.tenantId}/campaigns`,
      headers: { cookie: adminCookie },
    });
    expect(res.statusCode).toBe(200);
  });

  it('/auth/me do cliente traz as empresas e as permissões por empresa', async () => {
    const res = await h.app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie: ana.cookie },
    });
    const body = res.json();
    expect(body.kind).toBe('customer');
    expect(body.memberships).toHaveLength(1);
    expect(body.memberships[0]).toMatchObject({
      tenantId: ana.tenantId,
      role: 'owner',
      tenantName: 'Loja da Ana',
      approvalStatus: 'draft',
    });
    expect(body.memberships[0].permissions).toContain('campaigns.write');
    expect(body.memberships[0].permissions).not.toContain('numbers.manage');
  });
});

describe('papéis de membro', () => {
  it('nenhum papel de cliente recebe permissão exclusiva da plataforma', () => {
    for (const role of ['owner', 'admin', 'agent', 'viewer'] as const) {
      for (const p of PLATFORM_ONLY) expect(canMember(role, p)).toBe(false);
    }
  });

  it('visualizador só lê; o atendente só responde na caixa de entrada (F2)', () => {
    const writes = (Object.keys(PERMISSIONS) as Permission[]).filter((p) => !p.endsWith('.read'));
    expect(writes.filter((p) => canMember('viewer', p))).toEqual([]);
    expect(writes.filter((p) => canMember('agent', p))).toEqual(['inbox.reply']);
  });

  it('visualizador da empresa não inicia disparo (403)', async () => {
    const [u] = await h.admin<{ id: string }[]>`
      insert into users (email, name, password_hash, totp_secret_enc, kind, role, email_verified_at)
      values ('visual@exemplo.com', 'Visual', 'x', '\\x00', 'customer', 'viewer', now()) returning id`;
    await h.admin`insert into tenant_members (tenant_id, user_id, role) values (${ana.tenantId}, ${u?.id ?? ''}, 'viewer')`;
    // a sessão resolve as empresas a cada requisição: basta uma sessão nova desse usuário
    const session = await h.app.get(SessionService).create(u?.id ?? '', {});
    const res = await h.app.inject({
      method: 'POST',
      url: `/api/v1/tenants/${ana.tenantId}/campaigns/${randomUUID()}/start`,
      headers: { cookie: `bm_sid=${session.token}` },
    });
    expect(res.statusCode).toBe(403);
  });
});
