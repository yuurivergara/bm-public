import { createHash, randomUUID } from 'node:crypto';
import { appSecretProof, signMetaPayload } from '@bm/meta-client';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

/**
 * meta-sim — simulador da Graph API para dev, CI e staging.
 *
 * Guarda objetos (portfolio, WABA, número) com os campos nativos da Meta, vindos das fixtures,
 * e responde como a Graph API: versão no caminho, Bearer + appsecret_proof obrigatórios,
 * filtro por `fields`, objeto de erro padrão. Erros podem ser injetados e webhooks assinados
 * podem ser emitidos para a plataforma. Rotas de controle ficam sob /_sim.
 */

export type MetaObject = Record<string, unknown> & { id: string };
type Kind = 'business' | 'waba' | 'phone_number' | 'template';

interface StoredObject {
  kind: Kind;
  data: MetaObject;
  parentId?: string;
}

interface TokenInfo {
  /** IDs de objetos que o token alcança (portfolio/WABA; números herdam da WABA). */
  assets: Set<string>;
  scopes: string[];
  appId: string;
  type: 'SYSTEM_USER' | 'USER' | 'APP' | 'BUSINESS_INTEGRATION';
  valid: boolean;
}

export interface InjectedError {
  method?: string;
  /** Trecho do caminho (sem versão), ex.: "/phone_numbers". */
  pathIncludes?: string;
  /** Segura a resposta por este tempo (simula a Meta lenta: timeout com o pedido já processado). */
  delayMs?: number;
  /** Sem `status`/`error`, só atrasa e responde normalmente. */
  status?: number;
  error?: {
    message: string;
    type?: string;
    code: number;
    error_subcode?: number;
    error_data?: unknown;
  };
  /** Quantas vezes aplicar (padrão 1). */
  times?: number;
}

export interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, unknown>;
  body: unknown;
  at: string;
}

export interface SimMessage {
  wamid: string;
  phoneId: string;
  wabaId: string;
  to: string;
  template: { name: string; language: string; parameters: unknown[]; components?: unknown[] };
  at: string;
}

/** Mensagem de atendimento aceita (F2). */
export interface SimServiceMessage {
  wamid: string;
  phoneId: string;
  wabaId: string;
  /** telefone (só dígitos) ou BSUID */
  to: string;
  type: string;
  content: unknown;
  replyTo?: string;
  at: string;
}

export interface MetaSimOptions {
  appSecret: string;
  graphVersion: string;
  appId?: string;
  /** Destino dos webhooks emitidos (ex.: https://api/webhooks/meta). */
  webhookUrl?: string;
  /**
   * Staging: depois de aceitar uma mensagem, emite sozinho os webhooks sent → delivered → read
   * (destinos terminados em 999 recebem `failed` 131026). Precisa de webhookUrl.
   */
  autoStatus?: boolean;
  logger?: boolean;
}

export interface FixtureInput {
  token?: string;
  scopes?: string[];
  business: MetaObject;
  wabas?: (MetaObject & { phone_numbers?: MetaObject[] })[];
}

const graphError = (
  reply: FastifyReply,
  status: number,
  error: {
    message: string;
    type?: string;
    code: number;
    error_subcode?: number;
    error_data?: unknown;
  },
) =>
  reply.status(status).send({
    error: { type: 'OAuthException', ...error, fbtrace_id: `SIM${randomUUID().slice(0, 12)}` },
  });

export class MetaSimState {
  readonly objects = new Map<string, StoredObject>();
  readonly tokens = new Map<string, TokenInfo>();
  readonly subscribedApps = new Map<string, Set<string>>();
  /** Desvio da URL de webhook por WABA (override_callback_uri). */
  readonly webhookOverrides = new Map<string, { uri: string; verifyToken: string }>();
  readonly errors: InjectedError[] = [];
  readonly requests: RecordedRequest[] = [];
  /** Último código de verificação "enviado" por número (o que chegaria por SMS/voz). */
  readonly verificationCodes = new Map<string, string>();
  /** Tentativas de register/deregister por número (limite: 10 em 72 h, §10.4). */
  readonly registrationAttempts = new Map<string, number[]>();
  /** Embedded Signup: código do FB.login (uso único) → token de negócio que ele vira. */
  readonly signupCodes = new Map<string, string>();
  /** Mensagens aceitas em POST /{phone}/messages, por wamid. */
  readonly messages = new Map<string, SimMessage>();
  /** Mensagens de atendimento (texto/mídia) aceitas, por wamid (F2). */
  readonly serviceMessages = new Map<string, SimServiceMessage>();
  /** Última mensagem do usuário por `phoneId|telefone` e `phoneId|BSUID` (janela de 24 h). */
  readonly lastInbound = new Map<string, number>();
  /** Mídia enviada por upload ou recebida (id → bytes). */
  readonly media = new Map<
    string,
    { data: Buffer; mime: string; sha256: string; phoneId: string }
  >();

  reset() {
    this.signupCodes.clear();
    this.verificationCodes.clear();
    this.registrationAttempts.clear();
    this.messages.clear();
    this.serviceMessages.clear();
    this.lastInbound.clear();
    this.media.clear();
    this.objects.clear();
    this.tokens.clear();
    this.subscribedApps.clear();
    this.webhookOverrides.clear();
    this.errors.length = 0;
    this.requests.length = 0;
  }

  /** Cria portfolio, WABAs e números; devolve o token com acesso a eles. */
  addFixture(input: FixtureInput, appId: string): { token: string } {
    const token = input.token ?? `EAASIM${randomUUID().replace(/-/g, '')}`;
    const assets = new Set<string>([input.business.id]);
    this.objects.set(input.business.id, { kind: 'business', data: input.business });
    for (const w of input.wabas ?? []) {
      const { phone_numbers: phones = [], ...waba } = w;
      this.objects.set(waba.id, {
        kind: 'waba',
        data: waba as MetaObject,
        parentId: input.business.id,
      });
      assets.add(waba.id);
      for (const p of phones) {
        this.objects.set(p.id, { kind: 'phone_number', data: p, parentId: waba.id });
      }
    }
    const existing = this.tokens.get(token);
    this.tokens.set(token, {
      assets: new Set([...(existing?.assets ?? []), ...assets]),
      scopes: input.scopes ?? ['whatsapp_business_management', 'whatsapp_business_messaging'],
      appId,
      type: 'SYSTEM_USER',
      valid: true,
    });
    return { token };
  }

  canAccess(token: TokenInfo, id: string): boolean {
    if (token.assets.has(id)) return true;
    const obj = this.objects.get(id);
    return !!obj?.parentId && this.canAccess(token, obj.parentId);
  }

  takeError(method: string, path: string): InjectedError | undefined {
    const idx = this.errors.findIndex(
      (e) =>
        (!e.method || e.method === method) && (!e.pathIncludes || path.includes(e.pathIncludes)),
    );
    if (idx < 0) return undefined;
    const e = this.errors[idx] as InjectedError;
    e.times = (e.times ?? 1) - 1;
    if (e.times <= 0) this.errors.splice(idx, 1);
    return e;
  }
}

const randomMetaId = () =>
  String(100_000_000_000_000 + Math.floor(Math.random() * 899_999_999_999_999));
const REG_WINDOW_MS = 72 * 3600 * 1000;

function pickFields(obj: MetaObject, fields: unknown): MetaObject {
  if (typeof fields !== 'string' || !fields.trim()) return obj;
  const out: MetaObject = { id: obj.id };
  for (const f of fields.split(',').map((s) => s.trim())) {
    // suporta "campo{sub}" de forma simples: devolve o campo inteiro
    const name = f.replace(/\{.*$/, '');
    if (name in obj) out[name] = obj[name];
  }
  return out;
}

export function createMetaSim(opts: MetaSimOptions) {
  const appId = opts.appId ?? '1000000000000001';
  const state = new MetaSimState();
  const app: FastifyInstance = Fastify({ logger: opts.logger ?? false });
  void app.register(multipart, { limits: { fileSize: 101 * 1024 * 1024, files: 1 } });
  const WINDOW_MS = 24 * 3600 * 1000;
  const newMediaId = () =>
    String(Date.now()) + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');

  const v = opts.graphVersion;

  /** Autenticação no estilo Graph: Bearer + appsecret_proof. */
  function auth(req: FastifyRequest, reply: FastifyReply): TokenInfo | undefined {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : undefined;
    const q = req.query as Record<string, string | undefined>;
    // Token de app (`app_id|app_secret`): só serve para /debug_token e não alcança ativos.
    const appToken: TokenInfo | undefined =
      token === `${appId}|${opts.appSecret}`
        ? { assets: new Set(), scopes: [], appId, type: 'APP', valid: true }
        : undefined;
    const info = token ? (appToken ?? state.tokens.get(token)) : undefined;
    if (!token || !info?.valid) {
      graphError(reply, 401, {
        message: 'Invalid OAuth access token - Cannot parse access token',
        code: 190,
      });
      return undefined;
    }
    if (q.appsecret_proof !== appSecretProof(token, opts.appSecret)) {
      graphError(reply, 400, {
        message: 'Invalid appsecret_proof provided in the API argument',
        code: 100,
      });
      return undefined;
    }
    return info;
  }

  app.addHook('preHandler', async (req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (path.startsWith('/_sim') || path === '/healthz') return;
    if (!path.startsWith(`/${v}/`)) {
      return graphError(reply, 400, { message: `Unknown API version (sim: ${v})`, code: 2635 });
    }
    const rel = path.slice(v.length + 1);
    state.requests.push({
      method: req.method,
      path: rel,
      query: { ...(req.query as object), appsecret_proof: undefined, client_secret: undefined },
      body:
        req.body && typeof req.body === 'object' && 'verify_token' in req.body
          ? { ...(req.body as object), verify_token: '***' }
          : req.body,
      at: new Date().toISOString(),
    });
    const injected = state.takeError(req.method, rel);
    if (injected?.delayMs) await new Promise((r) => setTimeout(r, injected.delayMs));
    if (injected?.status && injected.error) {
      return graphError(reply, injected.status, injected.error);
    }
  });

  // ---------------------------------------------------------------- Graph API
  /** Embedded Signup: troca do código (docs/10 §13). Sem Bearer; client_id + client_secret na query. */
  app.get(`/${v}/oauth/access_token`, async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    if (q.client_id !== appId || q.client_secret !== opts.appSecret) {
      return graphError(reply, 400, {
        message: 'Error validating client secret.',
        code: 1,
      });
    }
    const token = q.code ? state.signupCodes.get(q.code) : undefined;
    if (!token) {
      return graphError(reply, 400, {
        message: 'This authorization code has been used.',
        code: 100,
        error_subcode: 36009,
      });
    }
    state.signupCodes.delete(q.code as string);
    return { access_token: token, token_type: 'bearer' };
  });

  app.get(`/${v}/debug_token`, async (req, reply) => {
    if (!auth(req, reply)) return reply;
    const input = (req.query as Record<string, string>).input_token;
    const info = input ? state.tokens.get(input) : undefined;
    return {
      data: info
        ? {
            app_id: info.appId,
            type: info.type,
            is_valid: info.valid,
            scopes: info.scopes,
            // Como na Meta: escopos do WhatsApp apontam para WABAs; business_management, para portfolios.
            granular_scopes: info.scopes.map((scope) => ({
              scope,
              target_ids: [...info.assets].filter(
                (id) =>
                  state.objects.get(id)?.kind ===
                  (scope.startsWith('whatsapp_') ? 'waba' : 'business'),
              ),
            })),
            expires_at: 0,
          }
        : { is_valid: false },
    };
  });

  app.get<{ Params: { id: string } }>(`/${v}/:id/phone_numbers`, async (req, reply) => {
    const token = auth(req, reply);
    if (!token) return reply;
    const waba = state.objects.get(req.params.id);
    if (waba?.kind !== 'waba' || !state.canAccess(token, waba.data.id)) {
      return notFound(reply, req.params.id);
    }
    const data = [...state.objects.values()]
      .filter((o) => o.kind === 'phone_number' && o.parentId === waba.data.id)
      .map((o) => pickFields(o.data, (req.query as Record<string, string>).fields));
    return { data, paging: { cursors: { before: 'B', after: 'A' } } };
  });

  app.get<{ Params: { id: string } }>(`/${v}/:id/subscribed_apps`, async (req, reply) => {
    const token = auth(req, reply);
    if (!token) return reply;
    const waba = state.objects.get(req.params.id);
    if (waba?.kind !== 'waba' || !state.canAccess(token, waba.data.id)) {
      return notFound(reply, req.params.id);
    }
    const apps = [...(state.subscribedApps.get(waba.data.id) ?? [])];
    const override = state.webhookOverrides.get(waba.data.id);
    return {
      data: apps.map((id) => ({
        whatsapp_business_api_data: { id, name: 'BM Platform (sim)' },
        ...(override ? { override_callback_uri: override.uri } : {}),
      })),
    };
  });

  app.post<{ Params: { id: string } }>(`/${v}/:id/subscribed_apps`, async (req, reply) => {
    const token = auth(req, reply);
    if (!token) return reply;
    const waba = state.objects.get(req.params.id);
    if (waba?.kind !== 'waba' || !state.canAccess(token, waba.data.id)) {
      return notFound(reply, req.params.id);
    }
    // Desvio da URL de callback por WABA: com os dois campos grava; sem corpo, remove.
    const body = (req.body ?? {}) as { override_callback_uri?: unknown; verify_token?: unknown };
    if (body.override_callback_uri !== undefined || body.verify_token !== undefined) {
      const uri = body.override_callback_uri;
      if (typeof uri !== 'string' || !uri.startsWith('https://') || uri.length > 200) {
        return graphError(reply, 400, {
          message: '(#100) Param override_callback_uri must be a valid https URL',
          code: 100,
        });
      }
      if (typeof body.verify_token !== 'string' || !body.verify_token) {
        return graphError(reply, 400, {
          message: '(#100) Param verify_token is required',
          code: 100,
        });
      }
      state.webhookOverrides.set(waba.data.id, { uri, verifyToken: body.verify_token });
    } else {
      state.webhookOverrides.delete(waba.data.id);
    }
    const set = state.subscribedApps.get(waba.data.id) ?? new Set<string>();
    set.add(token.appId);
    state.subscribedApps.set(waba.data.id, set);
    return { success: true };
  });

  // ---------------------------------------------------------------- registro de número (§10)
  type Q = Record<string, string | undefined>;
  type B = Record<string, unknown> | undefined;
  const invalidParam = (reply: FastifyReply, message: string) =>
    graphError(reply, 400, { message: `(#100) ${message}`, code: 100 });

  function ownedPhone(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const token = auth(req, reply);
    if (!token) return undefined;
    const obj = state.objects.get(req.params.id);
    if (obj?.kind !== 'phone_number' || !state.canAccess(token, obj.data.id)) {
      notFound(reply, req.params.id);
      return undefined;
    }
    return obj;
  }

  function registrationLimited(phoneId: string): boolean {
    const now = Date.now();
    const recent = (state.registrationAttempts.get(phoneId) ?? []).filter(
      (t) => now - t < REG_WINDOW_MS,
    );
    recent.push(now);
    state.registrationAttempts.set(phoneId, recent);
    return recent.length > 10;
  }

  app.post<{ Params: { id: string } }>(`/${v}/:id/phone_numbers`, async (req, reply) => {
    const token = auth(req, reply);
    if (!token) return reply;
    const waba = state.objects.get(req.params.id);
    if (waba?.kind !== 'waba' || !state.canAccess(token, waba.data.id)) {
      return notFound(reply, req.params.id);
    }
    const body = (req.body ?? {}) as B & {
      cc?: string;
      phone_number?: string;
      verified_name?: string;
    };
    if (!body.cc || !body.phone_number || !body.verified_name) {
      return invalidParam(reply, 'cc, phone_number e verified_name são obrigatórios');
    }
    const digits = `${body.cc}${String(body.phone_number).replace(/\D/g, '')}`;
    // ⚠️ a doc não define a recriação; o sim devolve o mesmo id (idempotente)
    const existing = [...state.objects.values()].find(
      (o) =>
        o.kind === 'phone_number' &&
        o.parentId === waba.data.id &&
        String(o.data.display_phone_number).replace(/\D/g, '') === digits,
    );
    if (existing) return { id: existing.data.id };
    const id = randomMetaId();
    state.objects.set(id, {
      kind: 'phone_number',
      parentId: waba.data.id,
      data: {
        id,
        display_phone_number: `+${digits}`,
        verified_name: body.verified_name,
        name_status: 'PENDING_REVIEW',
        code_verification_status: 'NOT_VERIFIED',
        quality_rating: 'UNKNOWN',
        status: 'PENDING',
      },
    });
    return { id };
  });

  app.post<{ Params: { id: string } }>(`/${v}/:id/request_code`, async (req, reply) => {
    const phone = ownedPhone(req, reply);
    if (!phone) return reply;
    const q = { ...(req.query as Q), ...((req.body as Q) ?? {}) };
    if (!q.code_method || !['SMS', 'VOICE'].includes(q.code_method) || !q.language) {
      return invalidParam(reply, 'code_method (SMS|VOICE) e language são obrigatórios');
    }
    if (phone.data.code_verification_status === 'VERIFIED') {
      return graphError(reply, 400, { message: 'Phone number is already verified', code: 136024 });
    }
    state.verificationCodes.set(
      phone.data.id,
      String(Math.floor(100_000 + Math.random() * 900_000)),
    );
    return { success: true };
  });

  app.post<{ Params: { id: string } }>(`/${v}/:id/verify_code`, async (req, reply) => {
    const phone = ownedPhone(req, reply);
    if (!phone) return reply;
    const q = { ...(req.query as Q), ...((req.body as Q) ?? {}) };
    const expected = state.verificationCodes.get(phone.data.id);
    if (!q.code || !expected || q.code !== expected) {
      return invalidParam(reply, 'The verification code is invalid or has expired');
    }
    state.verificationCodes.delete(phone.data.id);
    phone.data.code_verification_status = 'VERIFIED';
    return { success: true, id: phone.data.id };
  });

  app.post<{ Params: { id: string } }>(`/${v}/:id/register`, async (req, reply) => {
    const phone = ownedPhone(req, reply);
    if (!phone) return reply;
    const body = (req.body ?? {}) as { messaging_product?: string; pin?: string };
    if (body.messaging_product !== 'whatsapp' || !/^\d{6}$/.test(body.pin ?? '')) {
      return invalidParam(reply, 'messaging_product=whatsapp e pin de 6 dígitos são obrigatórios');
    }
    if (registrationLimited(phone.data.id)) {
      return graphError(reply, 400, {
        message:
          'Registration or Deregistration failed because there were too many attempts for this phone number in a short period of time',
        code: 133016,
      });
    }
    if (phone.data.code_verification_status !== 'VERIFIED') {
      return graphError(reply, 400, {
        message: 'Phone number needs to be verified before registering.',
        code: 133006,
      });
    }
    if (phone.data.two_step_pin && phone.data.two_step_pin !== body.pin) {
      return graphError(reply, 400, {
        message: 'Two-step verification PIN incorrect.',
        code: 133005,
      });
    }
    phone.data.two_step_pin = body.pin;
    phone.data.status = 'CONNECTED';
    return { success: true };
  });

  app.post<{ Params: { id: string } }>(`/${v}/:id/deregister`, async (req, reply) => {
    const phone = ownedPhone(req, reply);
    if (!phone) return reply;
    if (registrationLimited(phone.data.id)) {
      return graphError(reply, 400, { message: 'Too many attempts', code: 133016 });
    }
    phone.data.status = 'DISCONNECTED';
    return { success: true };
  });

  // ---------------------------------------------------------------- templates (§11)
  function ownedWaba(req: FastifyRequest<{ Params: { id: string } }>, reply: FastifyReply) {
    const token = auth(req, reply);
    if (!token) return undefined;
    const waba = state.objects.get(req.params.id);
    if (waba?.kind !== 'waba' || !state.canAccess(token, waba.data.id)) {
      notFound(reply, req.params.id);
      return undefined;
    }
    return waba;
  }
  const templatesOf = (wabaId: string) =>
    [...state.objects.values()].filter((o) => o.kind === 'template' && o.parentId === wabaId);

  app.post<{ Params: { id: string } }>(`/${v}/:id/message_templates`, async (req, reply) => {
    const waba = ownedWaba(req, reply);
    if (!waba) return reply;
    const b = (req.body ?? {}) as {
      name?: string;
      language?: string;
      category?: string;
      parameter_format?: string;
      components?: unknown[];
    };
    if (!b.name || !/^[a-z0-9_]{1,512}$/.test(b.name))
      return invalidParam(reply, 'Invalid parameter: name');
    if (!b.language || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(b.language)) {
      return invalidParam(reply, 'Invalid parameter: language');
    }
    const category = String(b.category ?? '').toUpperCase();
    if (!['AUTHENTICATION', 'MARKETING', 'UTILITY'].includes(category)) {
      return invalidParam(reply, 'Invalid parameter: category');
    }
    if (!Array.isArray(b.components) || b.components.length === 0) {
      return invalidParam(reply, 'Invalid parameter: components');
    }
    if (
      templatesOf(waba.data.id).some(
        (t) => t.data.name === b.name && t.data.language === b.language,
      )
    ) {
      return graphError(reply, 400, {
        message: 'Content in This Language Already Exists',
        code: 100,
        error_subcode: 2388024,
      });
    }
    const id = randomMetaId();
    const upper = (c: unknown) => {
      const comp = { ...(c as Record<string, unknown>) };
      if (typeof comp.type === 'string') comp.type = comp.type.toUpperCase();
      if (typeof comp.format === 'string') comp.format = comp.format.toUpperCase();
      return comp;
    };
    state.objects.set(id, {
      kind: 'template',
      parentId: waba.data.id,
      data: {
        id,
        name: b.name,
        language: b.language,
        category,
        status: 'PENDING',
        parameter_format: String(b.parameter_format ?? 'POSITIONAL').toUpperCase(),
        components: b.components.map(upper),
        quality_score: { score: 'UNKNOWN', date: Math.floor(Date.now() / 1000) },
      },
    });
    return { id, status: 'PENDING', category };
  });

  app.get<{ Params: { id: string } }>(`/${v}/:id/message_templates`, async (req, reply) => {
    const waba = ownedWaba(req, reply);
    if (!waba) return reply;
    const q = req.query as Q;
    const data = templatesOf(waba.data.id)
      .filter((t) => !q.status || String(t.data.status).toUpperCase() === q.status.toUpperCase())
      .filter((t) => !q.name || t.data.name === q.name)
      .map((t) => pickFields(t.data, q.fields));
    return { data, paging: { cursors: { before: 'B', after: 'A' } } };
  });

  app.delete<{ Params: { id: string } }>(`/${v}/:id/message_templates`, async (req, reply) => {
    const waba = ownedWaba(req, reply);
    if (!waba) return reply;
    const q = req.query as Q;
    if (!q.name) return invalidParam(reply, 'name é obrigatório');
    const targets = templatesOf(waba.data.id).filter(
      (t) => t.data.name === q.name && (!q.hsm_id || t.data.id === q.hsm_id),
    );
    if (!targets.length) return notFound(reply, q.hsm_id ?? q.name);
    for (const t of targets) state.objects.delete(t.data.id);
    return { success: true };
  });

  app.get<{ Params: { id: string } }>(`/${v}/:id`, async (req, reply) => {
    const token = auth(req, reply);
    if (!token) return reply;
    const media = state.media.get(req.params.id);
    if (media) {
      return {
        messaging_product: 'whatsapp',
        url: `${req.protocol}://${req.headers.host}/_sim/media/${req.params.id}`,
        mime_type: media.mime,
        sha256: media.sha256,
        file_size: String(media.data.length),
        id: req.params.id,
      };
    }
    const obj = state.objects.get(req.params.id);
    if (!obj || !state.canAccess(token, obj.data.id)) return notFound(reply, req.params.id);
    return pickFields(obj.data, (req.query as Record<string, string>).fields);
  });

  function notFound(reply: FastifyReply, id: string) {
    return graphError(reply, 400, {
      message: `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`,
      type: 'GraphMethodException',
      code: 100,
      error_subcode: 33,
    });
  }

  // ---------------------------------------------------------------- envio (§8, §12)
  const bodyPlaceholders = (components: unknown) => {
    const body = (Array.isArray(components) ? components : []).find(
      (c) => String((c as { type?: string }).type).toUpperCase() === 'BODY',
    ) as { text?: string } | undefined;
    return [...new Set((body?.text ?? '').match(/\{\{\s*[\w]+\s*\}\}/g) ?? [])].length;
  };

  app.post<{ Params: { id: string } }>(`/${v}/:id/messages`, async (req, reply) => {
    const token = auth(req, reply);
    if (!token) return reply;
    const phone = state.objects.get(req.params.id);
    if (phone?.kind !== 'phone_number' || !state.canAccess(token, phone.data.id)) {
      return notFound(reply, req.params.id);
    }
    if (!token.scopes.includes('whatsapp_business_messaging')) {
      return graphError(reply, 403, { message: '(#10) Permission denied', code: 10 });
    }
    if (phone.data.status !== 'CONNECTED') {
      return graphError(reply, 400, { message: 'Account not registered', code: 133010 });
    }
    const b = (req.body ?? {}) as {
      messaging_product?: string;
      to?: string;
      type?: string;
      template?: {
        name?: string;
        language?: { code?: string };
        components?: { type?: string; parameters?: unknown[] }[];
      };
    };
    if (b.messaging_product !== 'whatsapp') return invalidParam(reply, 'messaging_product');
    const sb = (req.body ?? {}) as Record<string, unknown>;
    if (sb.status === 'read') {
      if (typeof sb.message_id !== 'string' || !sb.message_id) {
        return graphError(reply, 400, { message: 'Invalid message_id', code: 131009 });
      }
      return { success: true };
    }
    if (b.type !== 'template') return serviceSend(reply, phone, sb);
    if (typeof b.to !== 'string' || !/^\+?\d{8,15}$/.test(b.to)) return invalidParam(reply, 'to');
    if (b.type !== 'template' || !b.template?.name || !b.template.language?.code) {
      return graphError(reply, 400, { message: 'Required parameter is missing', code: 131008 });
    }
    const tpl = templatesOf(String(phone.parentId)).find(
      (t) => t.data.name === b.template?.name && t.data.language === b.template?.language?.code,
    );
    if (tpl?.data.status !== 'APPROVED') {
      return graphError(reply, 404, {
        message: 'Template name does not exist in the translation',
        code: 132001,
      });
    }
    const params =
      b.template.components?.find((c) => String(c.type).toLowerCase() === 'body')?.parameters ?? [];
    if (params.length !== bodyPlaceholders(tpl.data.components)) {
      return graphError(reply, 400, {
        message: 'Number of parameters does not match the expected number of params',
        code: 132000,
      });
    }
    // cabeçalho de mídia e botões com parâmetro (aproximação: a Meta responde 132000 quando faltam)
    const comps = (Array.isArray(tpl.data.components) ? tpl.data.components : []) as {
      type?: string;
      format?: string;
      buttons?: { type?: string; url?: string }[];
    }[];
    const sent = b.template.components ?? [];
    const head = comps.find((c) => String(c.type).toUpperCase() === 'HEADER');
    const fmt = String(head?.format ?? 'TEXT').toLowerCase();
    if (head && ['image', 'video', 'document'].includes(fmt)) {
      const hp = sent.find((c) => String(c.type).toLowerCase() === 'header')?.parameters?.[0] as
        | Record<string, { link?: string; id?: string } | string>
        | undefined;
      const media = hp?.[fmt] as { link?: string; id?: string } | undefined;
      if (hp?.type !== fmt || !(media?.link || media?.id)) {
        return graphError(reply, 400, {
          message: 'Number of parameters does not match the expected number of params',
          code: 132000,
        });
      }
    }
    const tplButtons = comps
      .filter((c) => String(c.type).toUpperCase() === 'BUTTONS')
      .flatMap((c) => c.buttons ?? []);
    for (const [i, tb] of tplButtons.entries()) {
      const type = String(tb.type).toUpperCase();
      const needs =
        type === 'URL' && /\{\{/.test(tb.url ?? '')
          ? 'url'
          : type === 'COPY_CODE'
            ? 'copy_code'
            : null;
      if (!needs) continue;
      const sb = sent.find(
        (c) =>
          String(c.type).toLowerCase() === 'button' &&
          (c as { sub_type?: string }).sub_type === needs &&
          String((c as { index?: unknown }).index) === String(i),
      );
      if (!sb?.parameters?.length) {
        return graphError(reply, 400, {
          message: 'Number of parameters does not match the expected number of params',
          code: 132000,
        });
      }
    }
    const wamid = `wamid.${Buffer.from(randomUUID()).toString('base64')}`;
    const msg: SimMessage = {
      wamid,
      phoneId: phone.data.id,
      wabaId: String(phone.parentId),
      to: b.to.replace(/^\+/, ''),
      template: {
        name: tpl.data.name as string,
        language: tpl.data.language as string,
        parameters: params,
        components: sent,
      },
      at: new Date().toISOString(),
    };
    state.messages.set(wamid, msg);
    if (opts.autoStatus && opts.webhookUrl) {
      const url = opts.webhookUrl;
      const fail = msg.to.endsWith('999');
      const steps = fail ? ['failed'] : ['sent', 'delivered', 'read'];
      steps.forEach((st, i) => {
        setTimeout(
          () => void emitStatus(url, msg, st).catch(() => undefined),
          300 * (i + 1) + Math.floor(Math.random() * 200),
        );
      });
    }
    return {
      messaging_product: 'whatsapp',
      contacts: [{ input: b.to, wa_id: msg.to }],
      messages: [{ id: wamid, message_status: 'accepted' }],
    };
  });

  /** Mensagem de atendimento (docs/10 §15): só dentro da janela de 24 h do usuário. */
  function serviceSend(reply: FastifyReply, phone: StoredObject, b: Record<string, unknown>) {
    const to = typeof b.to === 'string' ? b.to.replace(/\D/g, '') : undefined;
    const recipient = typeof b.recipient === 'string' ? b.recipient : undefined;
    if (!to === !recipient) return invalidParam(reply, 'to');
    const type = String(b.type ?? '');
    const content = b[type] as Record<string, unknown> | undefined;
    if (!['text', 'image', 'video', 'document', 'audio'].includes(type) || !content) {
      return graphError(reply, 400, { message: 'Required parameter is missing', code: 131008 });
    }
    if (type === 'text') {
      const body = String(content.body ?? '');
      if (!body || body.length > 4096) return invalidParam(reply, 'text.body');
    } else if (!(typeof content.id === 'string' && state.media.has(content.id)) && !content.link) {
      return graphError(reply, 400, { message: 'Media upload error', code: 131053 });
    }
    const key = `${phone.data.id}|${to ?? recipient}`;
    const last = state.lastInbound.get(key);
    if (!last || Date.now() - last > WINDOW_MS) {
      return graphError(reply, 400, {
        message:
          'Re-engagement message: More than 24 hours have passed since the recipient last replied to the sender number.',
        code: 131047,
      });
    }
    const wamid = `wamid.${Buffer.from(randomUUID()).toString('base64')}`;
    const msg: SimServiceMessage = {
      wamid,
      phoneId: String(phone.data.id),
      wabaId: String(phone.parentId),
      to: (to ?? recipient) as string,
      type,
      content,
      replyTo: (b.context as { message_id?: string } | undefined)?.message_id,
      at: new Date().toISOString(),
    };
    state.serviceMessages.set(wamid, msg);
    return {
      messaging_product: 'whatsapp',
      contacts: [{ input: msg.to, wa_id: to ?? undefined }],
      messages: [{ id: wamid }],
    };
  }

  /** Upload de mídia (multipart: messaging_product, type, file) → {id}. */
  app.post<{ Params: { id: string } }>(`/${v}/:id/media`, async (req, reply) => {
    const token = auth(req, reply);
    if (!token) return reply;
    const phone = state.objects.get(req.params.id);
    if (phone?.kind !== 'phone_number' || !state.canAccess(token, phone.data.id)) {
      return notFound(reply, req.params.id);
    }
    let file: Buffer | undefined;
    let mime = '';
    let product = '';
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        file = await part.toBuffer();
        mime ||= part.mimetype;
      } else if (part.fieldname === 'type') mime = String(part.value);
      else if (part.fieldname === 'messaging_product') product = String(part.value);
    }
    if (product !== 'whatsapp') return invalidParam(reply, 'messaging_product');
    if (!file)
      return graphError(reply, 400, { message: 'Required parameter is missing', code: 100 });
    const id = newMediaId();
    state.media.set(id, {
      data: file,
      mime,
      sha256: createHash('sha256').update(file).digest('hex'),
      phoneId: phone.data.id,
    });
    return { id };
  });

  /** URL de download da mídia: só com Bearer válido (docs/10 §15). */
  app.get<{ Params: { id: string } }>('/_sim/media/:id', async (req, reply) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!state.tokens.get(token)?.valid) return reply.status(401).send('');
    const m = state.media.get(req.params.id);
    if (!m) return reply.status(404).send('');
    return reply.type(m.mime).send(m.data);
  });

  const metadataOf = (phoneId: string) => {
    const phone = state.objects.get(phoneId);
    return {
      display_phone_number: String(phone?.data.display_phone_number ?? '').replace(/\D/g, ''),
      phone_number_id: phoneId,
    };
  };

  /** Webhook de status (§3.1); `failed` leva errors[] com o código pedido (padrão 131026). */
  function emitStatus(
    url: string,
    msg: Pick<SimMessage, 'wamid' | 'phoneId' | 'wabaId' | 'to'>,
    status: string,
    errorCode?: number,
  ) {
    const ts = String(Math.floor(Date.now() / 1000));
    const st: Record<string, unknown> = {
      id: msg.wamid,
      status,
      timestamp: ts,
      recipient_id: msg.to,
    };
    if (status === 'sent') {
      st.pricing = { billable: true, pricing_model: 'PMP', type: 'regular', category: 'marketing' };
    }
    if (status === 'failed') {
      const code = errorCode ?? 131026;
      st.errors = [
        {
          code,
          title: 'Message undeliverable',
          message: 'Message undeliverable',
          error_data: { details: 'sim' },
        },
      ];
    }
    return emitWebhook(url, {
      entryId: msg.wabaId,
      field: 'messages',
      value: { messaging_product: 'whatsapp', metadata: metadataOf(msg.phoneId), statuses: [st] },
    });
  }

  app.get('/healthz', async () => ({ status: 'ok' }));

  // ---------------------------------------------------------------- controle (/_sim)
  app.post('/_sim/reset', async () => {
    state.reset();
    return { ok: true };
  });

  app.post<{ Body: FixtureInput }>('/_sim/fixtures', async (req) =>
    state.addFixture(req.body, appId),
  );

  /**
   * Simula um Embedded Signup concluído: cria os ativos do cliente (número já verificado no fluxo,
   * ainda não registrado) e devolve o código que o FB.login entregaria à página.
   */
  app.post<{ Body: FixtureInput }>('/_sim/embedded-signup', async (req) => {
    const { token } = state.addFixture(req.body, appId);
    const info = state.tokens.get(token);
    if (info) info.type = 'BUSINESS_INTEGRATION';
    const code = `SIMCODE${randomUUID().replace(/-/g, '')}`;
    state.signupCodes.set(code, token);
    return { code, token };
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/_sim/objects/:id',
    async (req, reply) => {
      const obj = state.objects.get(req.params.id);
      if (!obj) return reply.status(404).send({ error: 'not found' });
      Object.assign(obj.data, req.body);
      return obj.data;
    },
  );

  app.post<{ Body: { token: string; valid: boolean } }>(
    '/_sim/tokens/validity',
    async (req, reply) => {
      const info = state.tokens.get(req.body.token);
      if (!info) return reply.status(404).send({ error: 'not found' });
      info.valid = req.body.valid;
      return { ok: true };
    },
  );

  app.post<{ Body: InjectedError }>('/_sim/errors', async (req) => {
    state.errors.push(req.body);
    return { queued: state.errors.length };
  });

  app.get('/_sim/requests', async () => state.requests);

  app.get('/_sim/messages', async () => [...state.messages.values()]);

  /** Emite o webhook de status de uma mensagem aceita (sent | delivered | read | failed). */
  app.post<{
    Params: { wamid: string };
    Body: { status: string; errorCode?: number; url?: string };
  }>('/_sim/messages/:wamid/status', async (req, reply) => {
    const msg = state.messages.get(req.params.wamid) ?? state.serviceMessages.get(req.params.wamid);
    if (!msg) return reply.status(404).send({ error: 'mensagem desconhecida' });
    const url = req.body.url ?? opts.webhookUrl;
    if (!url) return reply.status(400).send({ error: 'webhookUrl não configurada' });
    return emitStatus(url, msg, req.body.status, req.body.errorCode);
  });

  /**
   * Mensagem recebida de um usuário (§3.2, docs/10 §15). Abre a janela de 24 h do par número×usuário.
   * `noPhone`: chega só com BSUID (usuário com username). Devolve o wamid gerado.
   */
  app.post<{
    Body: {
      phoneId: string;
      from?: string;
      userId?: string;
      noPhone?: boolean;
      name?: string;
      type?:
        | 'text'
        | 'image'
        | 'audio'
        | 'video'
        | 'document'
        | 'location'
        | 'reaction'
        | 'interactive';
      text?: string;
      button?: string;
      caption?: string;
      media?: { mime: string; data: string; filename?: string; voice?: boolean };
      location?: { latitude: number; longitude: number; name?: string; address?: string };
      reaction?: { messageId: string; emoji?: string };
      interactive?: { id: string; title: string; list?: boolean };
      contextWamid?: string;
      url?: string;
    };
  }>('/_sim/inbound', async (req, reply) => {
    const phone = state.objects.get(req.body.phoneId);
    if (phone?.kind !== 'phone_number')
      return reply.status(404).send({ error: 'número desconhecido' });
    const url = req.body.url ?? opts.webhookUrl;
    if (!url) return reply.status(400).send({ error: 'webhookUrl não configurada' });
    const b = req.body;
    const from = b.from?.replace(/\D/g, '');
    const userId = b.userId ?? (from ? `BR.${from}` : undefined);
    if (!from && !userId) return reply.status(400).send({ error: 'from ou userId' });
    const wamid = `wamid.${Buffer.from(randomUUID()).toString('base64')}`;
    const base: Record<string, unknown> = {
      ...(from && !b.noPhone ? { from } : {}),
      ...(userId ? { from_user_id: userId } : {}),
      id: wamid,
      timestamp: String(Math.floor(Date.now() / 1000)),
    };
    const ctx = b.contextWamid
      ? { context: { from: metadataOf(phone.data.id).display_phone_number, id: b.contextWamid } }
      : {};
    let message: Record<string, unknown>;
    if (b.button) {
      message = {
        context: {
          from: metadataOf(phone.data.id).display_phone_number,
          id: b.contextWamid ?? 'wamid.sim',
        },
        ...base,
        type: 'button',
        button: { payload: b.button, text: b.button },
      };
    } else if (b.media && ['image', 'audio', 'video', 'document'].includes(b.type ?? '')) {
      const data = Buffer.from(b.media.data, 'base64');
      const id = newMediaId();
      const sha256 = createHash('sha256').update(data).digest('hex');
      state.media.set(id, { data, mime: b.media.mime, sha256, phoneId: phone.data.id });
      const type = b.type as string;
      message = {
        ...ctx,
        ...base,
        type,
        [type]: {
          id,
          mime_type: b.media.mime,
          sha256,
          ...(b.caption && type !== 'audio' ? { caption: b.caption } : {}),
          ...(type === 'document' ? { filename: b.media.filename ?? 'arquivo' } : {}),
          ...(type === 'audio' ? { voice: b.media.voice ?? false } : {}),
        },
      };
    } else if (b.type === 'location' && b.location) {
      message = { ...ctx, ...base, type: 'location', location: b.location };
    } else if (b.type === 'reaction' && b.reaction) {
      message = {
        ...base,
        type: 'reaction',
        reaction: {
          message_id: b.reaction.messageId,
          ...(b.reaction.emoji ? { emoji: b.reaction.emoji } : {}),
        },
      };
    } else if (b.type === 'interactive' && b.interactive) {
      const it = b.interactive;
      message = {
        ...ctx,
        ...base,
        type: 'interactive',
        interactive: it.list
          ? { type: 'list_reply', list_reply: { id: it.id, title: it.title } }
          : { type: 'button_reply', button_reply: { id: it.id, title: it.title } },
      };
    } else {
      message = { ...ctx, ...base, type: 'text', text: { body: b.text ?? '' } };
    }
    const now = Date.now();
    if (from) state.lastInbound.set(`${phone.data.id}|${from}`, now);
    if (userId) state.lastInbound.set(`${phone.data.id}|${userId}`, now);
    const res = await emitWebhook(url, {
      entryId: String(phone.parentId),
      field: 'messages',
      value: {
        messaging_product: 'whatsapp',
        metadata: metadataOf(phone.data.id),
        contacts: [
          {
            profile: { name: b.name ?? 'Usuário (sim)' },
            ...(from && !b.noPhone ? { wa_id: from } : {}),
            ...(userId ? { user_id: userId } : {}),
          },
        ],
        messages: [message],
      },
    });
    return { ...(res as object), wamid };
  });

  /** Preferência de marketing do usuário (§3.3): stop | resume. */
  app.post<{ Body: { phoneId: string; waId: string; value: 'stop' | 'resume'; url?: string } }>(
    '/_sim/user-preferences',
    async (req, reply) => {
      const phone = state.objects.get(req.body.phoneId);
      if (phone?.kind !== 'phone_number')
        return reply.status(404).send({ error: 'número desconhecido' });
      const url = req.body.url ?? opts.webhookUrl;
      if (!url) return reply.status(400).send({ error: 'webhookUrl não configurada' });
      const waId = req.body.waId.replace(/\D/g, '');
      return emitWebhook(url, {
        entryId: String(phone.parentId),
        field: 'user_preferences',
        value: {
          messaging_product: 'whatsapp',
          metadata: metadataOf(phone.data.id),
          contacts: [{ wa_id: waId }],
          user_preferences: [
            {
              wa_id: waId,
              detail: `User requested to ${req.body.value} marketing messages`,
              category: 'marketing_messages',
              value: req.body.value,
              timestamp: Math.floor(Date.now() / 1000),
            },
          ],
        },
      });
    },
  );

  /**
   * O estado do simulador é só em memória: depois de reiniciar (deploy), um número já registrado
   * na plataforma some daqui. Esta rota o recria, CONNECTED, com o mesmo ID (staging-e2e).
   */
  app.post<{ Body: { wabaId?: string; id?: string; phone?: string; verifiedName?: string } }>(
    '/_sim/phones',
    async (req, reply) => {
      const { wabaId, id, phone, verifiedName } = req.body ?? {};
      const waba = wabaId ? state.objects.get(wabaId) : undefined;
      if (waba?.kind !== 'waba' || !id || !/^\d{5,25}$/.test(id) || !phone) {
        return reply.status(400).send({ error: 'wabaId (existente), id e phone são obrigatórios' });
      }
      const existed = state.objects.get(id)?.kind === 'phone_number';
      if (!existed) {
        state.objects.set(id, {
          kind: 'phone_number',
          parentId: waba.data.id,
          data: {
            id,
            display_phone_number: phone,
            verified_name: verifiedName ?? 'Sim',
            name_status: 'APPROVED',
            code_verification_status: 'VERIFIED',
            quality_rating: 'GREEN',
            status: 'CONNECTED',
          },
        });
      }
      return { id, restored: !existed };
    },
  );

  /** Código que o provedor de números receberia por SMS/voz (para testes). */
  app.get<{ Params: { id: string } }>('/_sim/verification-codes/:id', async (req, reply) => {
    const code = state.verificationCodes.get(req.params.id);
    if (!code) return reply.status(404).send({ error: 'sem código pendente' });
    return { code, sms: `WhatsApp code ${code.slice(0, 3)}-${code.slice(3)}` };
  });

  /**
   * Simula a revisão de um template: muda o status e, se houver URL, emite o webhook
   * message_template_status_update (payload como §3.9).
   */
  app.post<{
    Params: { id: string };
    Body: { event: string; reason?: string | null; category?: string; url?: string };
  }>('/_sim/templates/:id/review', async (req, reply) => {
    const t = state.objects.get(req.params.id);
    if (t?.kind !== 'template' || !t.parentId)
      return reply.status(404).send({ error: 'not found' });
    t.data.status = req.body.event;
    if (req.body.category) t.data.category = req.body.category;
    if (req.body.event === 'REJECTED') t.data.rejected_reason = req.body.reason ?? 'NONE';
    const url = req.body.url ?? opts.webhookUrl;
    const webhook = url
      ? await emitWebhook(url, {
          entryId: t.parentId,
          field: 'message_template_status_update',
          value: {
            event: req.body.event,
            message_template_id: Number(t.data.id),
            message_template_name: t.data.name,
            message_template_language: t.data.language,
            reason: req.body.event === 'REJECTED' ? (req.body.reason ?? 'NONE') : 'NONE',
            message_template_category: t.data.category,
          },
        })
      : null;
    return { template: t.data, webhook };
  });

  /** Emite um webhook assinado com o app secret (como a Meta faz). */
  app.post<{
    Body: {
      object?: string;
      entryId: string;
      field: string;
      value: unknown;
      url?: string;
      times?: number;
    };
  }>('/_sim/webhooks', async (req, reply) => {
    const url = req.body.url ?? opts.webhookUrl;
    if (!url) return reply.status(400).send({ error: 'webhookUrl não configurada' });
    const result = await emitWebhook(url, req.body);
    return result;
  });

  async function emitWebhook(
    url: string,
    input: { object?: string; entryId: string; field: string; value: unknown; times?: number },
  ) {
    const body = JSON.stringify({
      object: input.object ?? 'whatsapp_business_account',
      entry: [
        {
          id: input.entryId,
          time: Math.floor(Date.now() / 1000),
          changes: [{ field: input.field, value: input.value }],
        },
      ],
    });
    const statuses: number[] = [];
    for (let i = 0; i < (input.times ?? 1); i++) {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-hub-signature-256': signMetaPayload(body, opts.appSecret),
        },
        body,
      });
      statuses.push(res.status);
    }
    return { statuses };
  }

  return { app, state, appId, emitWebhook };
}

export type MetaSim = ReturnType<typeof createMetaSim>;
