import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CustomerAccount, createHarness, type Harness } from './harness';

let h: Harness;
let ana: CustomerAccount;
let bia: CustomerAccount;

beforeAll(async () => {
  h = await createHarness();
  ana = await h.signupCustomer({ company: 'Loja da Ana' });
  bia = await h.signupCustomer({ company: 'Loja da Bia' });
});
afterAll(async () => {
  await h?.close();
});

const call = (
  who: CustomerAccount,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  payload?: unknown,
) =>
  h.app.inject({
    method,
    url: `/api/v1/tenants/${who.tenantId}${path}`,
    headers: { cookie: who.cookie },
    payload: payload as object,
  });

async function newList(tenantId: string, name: string) {
  const [row] = await h.admin<{ id: string }[]>`
    insert into contact_lists (tenant_id, name) values (${tenantId}, ${name}) returning id`;
  return row?.id ?? '';
}

describe('projetos', () => {
  let projectId: string;

  it('cria, renomeia e lista', async () => {
    const created = await call(ana, 'POST', '/projects', {
      name: 'Black Friday',
      color: '#6d4dff',
    });
    expect(created.statusCode).toBe(201);
    projectId = created.json().id;
    expect((await call(ana, 'POST', '/projects', { name: 'x', color: 'roxo' })).statusCode).toBe(
      400,
    );
    const renamed = await call(ana, 'PATCH', `/projects/${projectId}`, {
      name: 'Black Friday 2026',
    });
    expect(renamed.json()).toMatchObject({ name: 'Black Friday 2026', color: '#6d4dff' });
    const list = await call(ana, 'GET', '/projects');
    expect(list.json().data).toEqual([
      expect.objectContaining({
        id: projectId,
        items: { phone_number: 0, list: 0, template: 0, campaign: 0 },
      }),
    ]);
  });

  it('coloca listas no projeto e filtra a listagem por projeto', async () => {
    const a = await newList(ana.tenantId, 'Compradores');
    const b = await newList(ana.tenantId, 'Leads');
    const res = await call(ana, 'PUT', `/projects/${projectId}/items`, { kind: 'list', ids: [a] });
    expect(res.json()).toEqual({ updated: 1 });
    const filtered = await call(ana, 'GET', `/lists?projectId=${projectId}`);
    expect(filtered.json().data.map((l: { id: string }) => l.id)).toEqual([a]);
    const all = await call(ana, 'GET', '/lists');
    expect(
      all
        .json()
        .data.map((l: { id: string }) => l.id)
        .sort(),
    ).toEqual([a, b].sort());
    const counts = await call(ana, 'GET', '/projects');
    expect(counts.json().data[0].items.list).toBe(1);
  });

  it('item de outra empresa não entra (404) e nada muda', async () => {
    const other = await newList(bia.tenantId, 'Lista da Bia');
    const mine = await newList(ana.tenantId, 'Minha');
    const res = await call(ana, 'PUT', `/projects/${projectId}/items`, {
      kind: 'list',
      ids: [mine, other],
    });
    expect(res.statusCode).toBe(404);
    const [row] = await h.admin`select project_id from contact_lists where id = ${mine}`;
    expect(row?.project_id).toBeNull();
    const [theirs] = await h.admin`select project_id from contact_lists where id = ${other}`;
    expect(theirs?.project_id).toBeNull();
  });

  it('projeto de outra empresa: invisível pela própria rota (404) e rota alheia negada (403)', async () => {
    expect((await call(bia, 'PATCH', `/projects/${projectId}`, { name: 'hack' })).statusCode).toBe(
      404,
    );
    const cross = await h.app.inject({
      method: 'GET',
      url: `/api/v1/tenants/${ana.tenantId}/projects`,
      headers: { cookie: bia.cookie },
    });
    expect(cross.statusCode).toBe(403);
  });

  it('excluir o projeto mantém os itens, só tira o vínculo', async () => {
    const del = await call(ana, 'DELETE', `/projects/${projectId}`);
    expect(del.statusCode).toBe(204);
    const lists = await call(ana, 'GET', '/lists');
    expect(lists.json().data).toHaveLength(3);
    const linked =
      await h.admin`select count(*)::int as n from contact_lists where tenant_id = ${ana.tenantId} and project_id is not null`;
    expect(linked[0]?.n).toBe(0);
    const audits =
      await h.admin`select action from audit_logs where tenant_id = ${ana.tenantId} and action like 'project.%' order by created_at`;
    expect(audits.map((x) => x.action)).toEqual([
      'project.create',
      'project.update',
      'project.assign',
      'project.delete',
    ]);
  });
});
