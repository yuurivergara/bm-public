import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type KeyProvider, LocalKeyProvider } from '@bm/shared';
import { z } from 'zod';

const base64Key = (bytes: number) =>
  z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length >= bytes, `deve ter ${bytes}+ bytes em base64`);

const schema = z.object({
  APP_ENV: z.enum(['dev', 'test', 'staging', 'prod']).default('dev'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  /** Chave mestra só para dev/test (proibida em staging/prod). */
  LOCAL_MASTER_KEY: base64Key(32).optional(),
  /**
   * Chave mestra de staging/prod na VPS (D-16, sem KMS no MVP). Fica fora do banco da aplicação
   * (variável de ambiente no Coolify + cópia no cofre de senhas do operador).
   */
  MASTER_KEY: base64Key(32).optional(),
  /** Identificador gravado em cada blob cifrado; troque (ex.: master-v2) ao rotacionar a chave. */
  MASTER_KEY_ID: z.string().min(1).max(64).default('master-v1'),
  KMS_KEY_ID: z.string().optional(),
  PHONE_HASH_PEPPER: base64Key(32),
  SESSION_COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(30),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().int().positive().default(12),
  AUTH_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(10),
  /** Requisições por minuto por IP na API (/api/*). */
  API_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(300),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // --- Meta (docs/10-meta-referencia.md) ---
  /** URL base da Graph API; em dev/CI/staging aponta para o meta-sim. */
  META_GRAPH_BASE_URL: z.string().url().default('https://graph.facebook.com'),
  META_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/, 'formato vNN.N')
    .default('v27.0'), // vigente em 2026-11 (docs/10-meta-referencia.md §1)
  META_APP_ID: z.string().regex(/^\d+$/).optional(),
  /** Assina appsecret_proof e valida X-Hub-Signature-256. Obrigatório em staging/prod. */
  META_APP_SECRET: z.string().min(16).optional(),
  /** Token do desafio de verificação do webhook (hub.verify_token). Obrigatório em staging/prod. */
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(16).optional(),
  META_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(15_000),
  /**
   * Embedded Signup (Tech Provider, S7): ID da configuração do Facebook Login for Business
   * (variação "WhatsApp Embedded Signup"). Sem ele, os links de conexão ficam desligados.
   */
  META_ES_CONFIG_ID: z.string().regex(/^\d+$/).optional(),
  /** URL pública do painel usada nos links de conexão (ex.: https://painel.exemplo.com). */
  PUBLIC_BASE_URL: z.string().url().optional(),
  /**
   * Desvio da URL de webhook por WABA (docs/10 §14). Quando o app da plataforma é compartilhado
   * com outro produto (a URL do app é dele), as WABAs conectadas pelo app da plataforma pedem à
   * Meta que `messages` venha para esta URL (ex.: https://painel.exemplo.com/webhooks/meta).
   * Templates e conta não aceitam desvio: o META_POLLER busca esses dados na Meta.
   */
  META_WEBHOOK_OVERRIDE_URL: z
    .string()
    .url()
    .refine((u) => u.startsWith('https://') && u.length <= 200, 'https e no máximo 200 caracteres')
    .optional(),
  /** Consulta periódica de templates e ativos (padrão: ligada quando há desvio de webhook). */
  META_POLLER_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  META_POLLER_INTERVAL_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(5 * 60_000),
  /** Validade do link de conexão de uso único (FR-PROV-01). */
  ONBOARDING_LINK_TTL_HOURS: z.coerce
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(24 * 7),
  /** Liga o processador de webhooks em segundo plano neste processo. */
  WEBHOOK_PROCESSOR_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  WEBHOOK_PROCESSOR_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  /** Mídia da caixa de entrada (F2): pasta no disco (volume bm-inbox-media em produção). */
  INBOX_MEDIA_DIR: z.string().default(join(tmpdir(), 'bm-inbox-media')),
  /** Maior mídia aceita: o limite da Meta para documento (docs/10 §15). */
  INBOX_MEDIA_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(100 * 1024 * 1024),
  INBOX_MEDIA_WORKER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  /** Abaixo deste espaço livre no disco da mídia o worker não baixa nada (e avisa no log). */
  INBOX_MEDIA_MIN_FREE_BYTES: z.coerce.number().int().nonnegative().default(2_000_000_000),
  INBOX_MEDIA_WORKER_INTERVAL_MS: z.coerce.number().int().positive().default(3_000),
  /** Pasta dos arquivos de importação enquanto são analisados (apagados depois). */
  IMPORT_DIR: z.string().default(join(tmpdir(), 'bm-imports')),
  /** Tamanho máximo do arquivo de contatos (1M linhas de CSV cabem com folga em 200 MB). */
  IMPORT_MAX_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(200 * 1024 * 1024),
  IMPORT_MAX_ROWS: z.coerce.number().int().positive().default(1_000_000),
  /** Liga o processador de importações em segundo plano neste processo. */
  IMPORT_PROCESSOR_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  IMPORT_PROCESSOR_INTERVAL_MS: z.coerce.number().int().positive().default(2_000),
  /** Motor de envio de campanhas (S5). */
  CAMPAIGN_ENGINE_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  CAMPAIGN_ENGINE_INTERVAL_MS: z.coerce.number().int().positive().default(1_000),
  /** Envios por número a cada ciclo (≈ msg/s com o intervalo padrão; a Meta permite 80/s). */
  CAMPAIGN_RATE_PER_TICK: z.coerce.number().int().min(1).max(80).default(40),
  /** Fração do limite de 24 h da Meta que a plataforma usa (o resto cobre envios fora dela). */
  CAPACITY_MARGIN: z.coerce.number().min(0.1).max(1).default(0.9),
  /** Limite assumido enquanto o portfolio não tem tier sincronizado (portfolio novo = 250). */
  DEFAULT_MESSAGING_LIMIT: z.coerce.number().int().positive().default(250),
  /** Quarentena de número liberado antes do reuso (FR-NUM-05). */
  NUMBER_QUARANTINE_DAYS: z.coerce.number().int().min(0).max(3650).default(90),

  // --- Twilio: fornecedor dos números de envio (deploy/set-twilio.sh) ---
  TWILIO_ACCOUNT_SID: z
    .string()
    .regex(/^AC[0-9a-f]{32}$/, 'Account SID começa com AC')
    .optional(),
  /** Autentica a API e assina os webhooks de voz (X-Twilio-Signature). */
  TWILIO_AUTH_TOKEN: z.string().min(16).optional(),
  /** URL base da API REST; em testes aponta para o simulador. */
  TWILIO_API_BASE_URL: z.string().url().default('https://api.twilio.com'),
  /** Pacote regulatório aprovado (BU…), exigido pela Twilio para número brasileiro. */
  TWILIO_BUNDLE_SID: z
    .string()
    .regex(/^BU[0-9a-f]{32}$/)
    .optional(),
  /** Endereço cadastrado na Twilio (AD…), quando o número exige. */
  TWILIO_ADDRESS_SID: z
    .string()
    .regex(/^AD[0-9a-f]{32}$/)
    .optional(),
  /** Tempo que a plataforma espera a ligação da Meta depois de pedir o código por voz. */
  NUMBER_CODE_CALL_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
  /**
   * Build do painel web (apps/web/dist). A API serve o SPA na mesma origem (o cookie de sessão é
   * SameSite=strict). Se a pasta não tiver index.html, o painel simplesmente não é servido.
   * Padrão: apps/web/dist relativo a este arquivo (src/ ou dist/); a imagem Docker define /app/web.
   */
  WEB_DIST_DIR: z.string().default(resolve(__dirname, '../../../web/dist')),
  /** Landing page (apps/site, HTML prerenderizado) servida em /. */
  SITE_DIST_DIR: z.string().default(resolve(__dirname, '../../../site/dist')),

  // --- E-mail (cadastro, verificação, senha, aprovação) ---
  /** smtp(s)://usuario:senha@host:porta. Sem ele os e-mails ficam só em email_outbox (dev/test). */
  SMTP_URL: z.string().url().optional(),
  MAIL_FROM: z.string().min(3).default('Vendra <nao-responda@vendra.comano.com.br>'),
});

export type AppConfig = z.infer<typeof schema>;
export const APP_CONFIG = Symbol('APP_CONFIG');

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Variável definida mas vazia (comum em compose: FOO=${FOO:-}) = ausente.
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuração inválida: ${issues}`);
  }
  const cfg = parsed.data;
  if (!cfg.LOCAL_MASTER_KEY && !cfg.MASTER_KEY && !cfg.KMS_KEY_ID) {
    throw new Error(
      'Configuração inválida: defina MASTER_KEY ou KMS_KEY_ID (staging/prod) ou LOCAL_MASTER_KEY (dev)',
    );
  }
  if ((cfg.APP_ENV === 'staging' || cfg.APP_ENV === 'prod') && cfg.LOCAL_MASTER_KEY) {
    throw new Error(
      'LOCAL_MASTER_KEY não é permitida em staging/prod; use MASTER_KEY ou KMS_KEY_ID',
    );
  }
  if (cfg.LOCAL_MASTER_KEY && cfg.MASTER_KEY) {
    throw new Error('Defina apenas uma chave mestra: MASTER_KEY ou LOCAL_MASTER_KEY');
  }
  if ((cfg.APP_ENV === 'staging' || cfg.APP_ENV === 'prod') && !cfg.SESSION_COOKIE_SECURE) {
    throw new Error('SESSION_COOKIE_SECURE deve ser true em staging/prod');
  }
  if (
    (cfg.APP_ENV === 'staging' || cfg.APP_ENV === 'prod') &&
    (!cfg.META_APP_SECRET || !cfg.META_WEBHOOK_VERIFY_TOKEN)
  ) {
    throw new Error('META_APP_SECRET e META_WEBHOOK_VERIFY_TOKEN são obrigatórios em staging/prod');
  }
  if (cfg.META_WEBHOOK_OVERRIDE_URL && !cfg.META_WEBHOOK_VERIFY_TOKEN) {
    throw new Error('META_WEBHOOK_OVERRIDE_URL exige META_WEBHOOK_VERIFY_TOKEN');
  }
  if (Boolean(cfg.TWILIO_ACCOUNT_SID) !== Boolean(cfg.TWILIO_AUTH_TOKEN)) {
    throw new Error('TWILIO_ACCOUNT_SID e TWILIO_AUTH_TOKEN vão juntos');
  }
  return cfg;
}

/** Escolhe o KeyProvider do envelope encryption conforme a configuração. */
export function keyProviderFromConfig(cfg: AppConfig): KeyProvider {
  if (cfg.MASTER_KEY) return new LocalKeyProvider(cfg.MASTER_KEY, cfg.MASTER_KEY_ID);
  if (cfg.LOCAL_MASTER_KEY) return new LocalKeyProvider(cfg.LOCAL_MASTER_KEY);
  throw new Error('KMS KeyProvider ainda não implementado; use MASTER_KEY (D-16)');
}
