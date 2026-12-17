import { startE2EServer } from './server';

export default async function globalSetup() {
  const server = await startE2EServer();
  process.env.E2E_BASE_URL = server.url;
  process.env.E2E_ADMIN_URL = server.adminUrl;
  process.env.E2E_MASTER_KEY = server.masterKey;
  return async () => server.stop();
}
