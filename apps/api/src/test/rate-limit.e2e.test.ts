import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';

let h: Harness;
beforeAll(async () => {
  h = await createHarness({ authRateLimit: 3 });
});
afterAll(async () => {
  await h?.close();
});

describe('rate limit de login', () => {
  it('responde 429 com código estável após o limite por IP', async () => {
    const attempt = () =>
      h.app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: 'a@b.com', password: 'x' },
      });
    for (let i = 0; i < 3; i++) expect((await attempt()).statusCode).toBe(401);
    const blocked = await attempt();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe('rate_limited');
  });
});

describe('limite geral da API', () => {
  let small: Harness;
  beforeAll(async () => {
    small = await createHarness({ env: { API_RATE_LIMIT_PER_MIN: '3' } });
  });
  afterAll(async () => {
    await small?.close();
  });

  it('conta só /api: arquivos do site e do painel não gastam o limite', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await small.app.inject({ method: 'GET', url: '/healthz' });
      expect(res.statusCode).toBe(200);
    }
    const api = () => small.app.inject({ method: 'GET', url: '/api/v1/public/plans' });
    for (let i = 0; i < 3; i++) expect((await api()).statusCode).toBe(200);
    expect((await api()).statusCode).toBe(429);
  });
});
