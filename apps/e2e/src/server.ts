import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { createApp } from '@bm/api/dist/app.js';
import { loadConfig } from '@bm/api/dist/config/config.js';
import { createTestDatabase } from '@bm/db';
import { E2E_MEDIA_DIR } from './paths';

/**
 * Sobe a API real (com o painel e o site já compilados) contra um banco isolado.
 * Usado pelo globalSetup do Playwright; as variáveis E2E_* chegam aos workers pelo ambiente.
 */
export async function startE2EServer() {
  const tdb = await createTestDatabase();
  const masterKey = randomBytes(32).toString('base64');
  const config = loadConfig({
    APP_ENV: 'test',
    DATABASE_URL: tdb.appUrl,
    LOCAL_MASTER_KEY: masterKey,
    PHONE_HASH_PEPPER: randomBytes(32).toString('base64'),
    SESSION_COOKIE_SECURE: 'false',
    AUTH_RATE_LIMIT_PER_MIN: '10000',
    API_RATE_LIMIT_PER_MIN: '100000',
    LOG_LEVEL: 'silent',
    META_APP_SECRET: 'segredo-do-app-meta-e2e',
    META_WEBHOOK_VERIFY_TOKEN: 'token-verificacao-e2e',
    META_GRAPH_BASE_URL: 'http://127.0.0.1:9',
    WEBHOOK_PROCESSOR_ENABLED: 'false',
    IMPORT_PROCESSOR_ENABLED: 'false',
    CAMPAIGN_ENGINE_ENABLED: 'false',
    META_POLLER_ENABLED: 'false',
    INBOX_MEDIA_WORKER_ENABLED: 'false',
    INBOX_MEDIA_DIR: E2E_MEDIA_DIR,
    WEB_DIST_DIR: resolve(__dirname, '../../web/dist'),
    SITE_DIST_DIR: resolve(__dirname, '../../site/dist'),
  });
  const app = await createApp(config);
  await app.listen(0, '127.0.0.1');
  const { port } = app.getHttpServer().address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    adminUrl: tdb.adminUrl,
    masterKey,
    stop: async () => {
      await app.close();
      await tdb.drop();
    },
  };
}
