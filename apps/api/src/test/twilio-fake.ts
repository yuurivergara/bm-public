import { randomBytes } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';

/**
 * Simulador mínimo da API REST da Twilio (2010-04-01) para os testes: busca, compra, consulta,
 * atualização e cancelamento de números, com Basic auth e erro no formato oficial.
 */
export interface TwilioFake {
  app: FastifyInstance;
  accountSid: string;
  authToken: string;
  /** Números à venda (resposta de AvailablePhoneNumbers). */
  available: { phone_number: string; locality?: string; voice?: boolean }[];
  /** Números da conta: sid → número. */
  owned: Map<string, { sid: string; phone_number: string; voice_url: string | null }>;
  /** Exige BundleSid na compra (como número brasileiro). */
  requireBundle: boolean;
  requests: { method: string; path: string; form?: Record<string, string> }[];
}

const hex = (n: number) => randomBytes(n).toString('hex');

export async function createTwilioFake(): Promise<TwilioFake & { url: string }> {
  const app = Fastify();
  const fake: TwilioFake = {
    app,
    accountSid: `AC${hex(16)}`,
    authToken: hex(16),
    available: [],
    owned: new Map(),
    requireBundle: true,
    requests: [],
  };
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))),
  );
  const err = (status: number, message: string, code?: number) => ({
    status,
    message,
    ...(code ? { code, more_info: `https://www.twilio.com/docs/errors/${code}` } : {}),
  });

  app.addHook('preHandler', async (req, reply) => {
    const expected = `Basic ${Buffer.from(`${fake.accountSid}:${fake.authToken}`).toString('base64')}`;
    fake.requests.push({
      method: req.method,
      path: req.url.split('?')[0] ?? req.url,
      form: req.body as Record<string, string> | undefined,
    });
    if (req.headers.authorization !== expected) {
      return reply.status(401).send(err(401, 'Authenticate', 20003));
    }
  });

  const base = `/2010-04-01/Accounts/:sid`;
  const own = (pn: { sid: string; phone_number: string; voice_url: string | null }) => ({
    ...pn,
    account_sid: fake.accountSid,
  });

  app.get(`${base}/AvailablePhoneNumbers/:cc/Local.json`, async () => ({
    available_phone_numbers: fake.available.map((n) => ({
      friendly_name: n.phone_number,
      phone_number: n.phone_number,
      locality: n.locality ?? null,
      region: null,
      iso_country: 'BR',
      address_requirements: 'local',
      beta: false,
      capabilities: { voice: n.voice ?? true, sms: false, mms: false, fax: false },
    })),
  }));

  app.post<{ Body: Record<string, string> }>(
    `${base}/IncomingPhoneNumbers.json`,
    async (req, reply) => {
      const { PhoneNumber, VoiceUrl, BundleSid } = req.body ?? {};
      if (!fake.available.some((n) => n.phone_number === PhoneNumber)) {
        return reply.status(400).send(err(400, 'Phone number is not available', 21422));
      }
      if (fake.requireBundle && !BundleSid) {
        return reply.status(400).send(err(400, 'Phone Number Requires a Bundle'));
      }
      const pn = {
        sid: `PN${hex(16)}`,
        phone_number: PhoneNumber ?? '',
        voice_url: VoiceUrl ?? null,
      };
      fake.owned.set(pn.sid, pn);
      fake.available = fake.available.filter((n) => n.phone_number !== PhoneNumber);
      return reply.status(201).send(own(pn));
    },
  );

  app.get<{ Querystring: { PhoneNumber?: string } }>(
    `${base}/IncomingPhoneNumbers.json`,
    async (req) => ({
      incoming_phone_numbers: [...fake.owned.values()]
        .filter((n) => !req.query.PhoneNumber || n.phone_number === req.query.PhoneNumber)
        .map(own),
    }),
  );

  app.post<{ Params: { pn: string }; Body: Record<string, string> }>(
    `${base}/IncomingPhoneNumbers/:pn`,
    async (req, reply) => {
      const pn = fake.owned.get(req.params.pn.replace(/\.json$/, ''));
      if (!pn) return reply.status(404).send(err(404, 'The requested resource was not found'));
      if (req.body?.VoiceUrl !== undefined) pn.voice_url = req.body.VoiceUrl;
      return own(pn);
    },
  );

  app.delete<{ Params: { pn: string } }>(`${base}/IncomingPhoneNumbers/:pn`, async (req, reply) => {
    const sid = req.params.pn.replace(/\.json$/, '');
    if (!fake.owned.delete(sid)) {
      return reply.status(404).send(err(404, 'The requested resource was not found'));
    }
    return reply.status(204).send();
  });

  const url = await app.listen({ host: '127.0.0.1', port: 0 });
  return Object.assign(fake, { url });
}
