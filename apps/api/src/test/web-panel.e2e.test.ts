import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';

/** Site (SITE_DIST_DIR) em / e painel (WEB_DIST_DIR) em /app, servidos pela API. */
describe('site e painel servidos pela API', () => {
  let h: Harness;
  const root = mkdtempSync(join(tmpdir(), 'bm-front-'));
  const web = join(root, 'web');
  const site = join(root, 'site');

  beforeAll(async () => {
    mkdirSync(join(web, 'assets'), { recursive: true });
    writeFileSync(join(web, 'index.html'), '<!doctype html><title>Painel</title>');
    writeFileSync(join(web, 'assets', 'app-abc123.js'), 'console.log(1)');
    mkdirSync(join(site, 'assets'), { recursive: true });
    mkdirSync(join(site, 'termos'));
    writeFileSync(join(site, 'index.html'), '<!doctype html><title>Vendra</title>');
    writeFileSync(join(site, 'termos', 'index.html'), '<!doctype html><title>Termos</title>');
    writeFileSync(join(site, 'assets', 'site-xyz.css'), 'body{}');
    h = await createHarness({ env: { WEB_DIST_DIR: web, SITE_DIST_DIR: site } });
  });
  afterAll(async () => {
    await h?.close();
    rmSync(root, { recursive: true, force: true });
  });

  const get = (url: string) => h.app.inject({ method: 'GET', url });

  it('a raiz e as páginas do site servem o HTML do site, sem cache', async () => {
    const home = await get('/');
    expect(home.statusCode).toBe(200);
    expect(home.body).toContain('<title>Vendra</title>');
    expect(home.headers['cache-control']).toBe('no-cache');
    for (const url of ['/termos', '/termos/']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).toContain('<title>Termos</title>');
    }
  });

  it('/app e as rotas do painel servem o index do painel, sem cache', async () => {
    for (const url of [
      '/app',
      '/app/',
      '/app/clientes',
      '/app/clientes/123/contatos?x=1',
      '/app/cadastro',
    ]) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.body, url).toContain('<title>Painel</title>');
    }
  });

  it('assets dos dois com cache longo', async () => {
    const a = await get('/app/assets/app-abc123.js');
    expect(a.statusCode).toBe(200);
    expect(a.headers['cache-control']).toContain('immutable');
    const b = await get('/assets/site-xyz.css');
    expect(b.statusCode).toBe(200);
    expect(b.headers['cache-control']).toContain('immutable');
  });

  it('links já enviados (/connect/:token) e rotas antigas do painel vão para /app', async () => {
    const res = await get('/connect/abc?x=1');
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/app/connect/abc?x=1');
    const old = await get('/clientes/123');
    expect(old.headers.location).toBe('/app/clientes/123');
  });

  it('API, webhooks, health e arquivos inexistentes continuam com 404 em JSON', async () => {
    for (const url of [
      '/api/v1/nao-existe',
      '/api',
      '/webhooks/outra',
      '/assets/sumiu.js',
      '/app/assets/sumiu.js',
    ]) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(404);
      expect(res.json().code, url).toBe('not_found');
    }
    // caminho com .. nunca sai da pasta: o Fastify normaliza e cai no redirecionamento do painel
    expect((await get('/../etc/passwd')).headers.location).toBe('/app/etc/passwd');
    expect((await get('/healthz')).statusCode).toBe(200);
    expect((await get('/api/v1/auth/me')).statusCode).toBe(401);
  });

  it('sem o build do site, a raiz vai para o painel', async () => {
    const other = await createHarness({
      env: { WEB_DIST_DIR: web, SITE_DIST_DIR: join(root, 'nada') },
    });
    try {
      const res = await other.app.inject({ method: 'GET', url: '/' });
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe('/app/');
      expect((await other.app.inject({ method: 'GET', url: '/app/x' })).body).toContain('Painel');
    } finally {
      await other.close();
    }
  });

  it('sem nenhum build a API não serve nada além da API', async () => {
    const other = await createHarness({
      env: { WEB_DIST_DIR: join(root, 'nada'), SITE_DIST_DIR: join(root, 'nada') },
    });
    try {
      expect((await other.app.inject({ method: 'GET', url: '/clientes' })).statusCode).toBe(404);
    } finally {
      await other.close();
    }
  });
});
