import { GraphHttp, type GraphHttpOptions } from './http';

/**
 * Cliente tipado da Graph API para ativos do WhatsApp Business.
 * Endpoints e campos conforme docs/10-meta-referencia.md (documentação oficial vigente).
 * Campos desconhecidos são preservados (index signature) e gravados em `meta_raw`.
 */

/** Campos pedidos em cada recurso (centralizados para ajuste quando a Meta mudar). */
export const FIELDS = {
  // §4.4 — o limite de mensagens é do portfolio
  business: ['id', 'name', 'verification_status', 'whatsapp_business_manager_messaging_limit'],
  // §4.1 — status/currency aparecem no guia oficial (exemplo verbatim), não na lista da referência
  waba: [
    'id',
    'name',
    'currency',
    'status',
    'timezone_id',
    'account_review_status',
    'business_verification_status',
  ],
  // §4.2/§4.3/§4.6 — `messaging_limit_tier` está depreciado; usar whatsapp_business_manager_messaging_limit
  phoneNumber: [
    'id',
    'display_phone_number',
    'verified_name',
    'name_status',
    'quality_rating',
    'code_verification_status',
    'status',
    'throughput',
    'whatsapp_business_manager_messaging_limit',
  ],
  // §11.3 — `quality_score` é objeto ({score, date, reason?}); motivo = `rejected_reason`
  template: [
    'id',
    'name',
    'language',
    'status',
    'category',
    'components',
    'parameter_format',
    'quality_score',
    'rejected_reason',
    'previous_category',
    'correct_category',
    'sub_category',
    'last_updated_time',
  ],
} as const;

export type TemplateCategory = 'AUTHENTICATION' | 'MARKETING' | 'UTILITY';

export interface MetaTemplate extends Open {
  id: string;
  name: string;
  language: string;
  status?: string;
  category?: string;
  components?: unknown[];
  parameter_format?: string;
  quality_score?: { score?: string; date?: number } | string;
  rejected_reason?: string;
  previous_category?: string;
  correct_category?: string;
  sub_category?: string;
}

export interface CreateTemplateInput {
  name: string;
  language: string;
  category: TemplateCategory;
  parameterFormat?: 'NAMED' | 'POSITIONAL';
  components: unknown[];
}

/** Lê `quality_score` nos dois formatos (objeto da API, string em payloads antigos). */
export function templateQuality(q: MetaTemplate['quality_score']): string | null {
  if (!q) return null;
  return typeof q === 'string' ? q : (q.score ?? null);
}

/** Tiers de limite de mensagens (§4.6) → número de usuários únicos/24 h; null = ilimitado/sem tier. */
export function messagingLimitValue(tier: string | undefined | null): number | null {
  switch (tier) {
    case 'TIER_50':
      return 50;
    case 'TIER_250':
      return 250;
    case 'TIER_1K':
      return 1000;
    case 'TIER_2K':
      return 2000;
    case 'TIER_10K':
      return 10_000;
    case 'TIER_100K':
      return 100_000;
    default:
      return null;
  }
}

type Open = Record<string, unknown>;

export interface MetaBusiness extends Open {
  id: string;
  name?: string;
  verification_status?: string;
  whatsapp_business_manager_messaging_limit?: string;
}

export interface MetaWaba extends Open {
  id: string;
  name?: string;
  currency?: string;
  timezone_id?: string;
  account_review_status?: string;
  status?: string;
}

export interface MetaPhoneNumber extends Open {
  id: string;
  display_phone_number?: string;
  verified_name?: string;
  name_status?: string;
  quality_rating?: string;
  code_verification_status?: string;
  /** ⚠️ formato da resposta não documentado (§4.3); lido de forma defensiva. */
  throughput?: { level?: string } | string;
  status?: string;
  whatsapp_business_manager_messaging_limit?: string;
}

export interface MetaDebugToken {
  app_id?: string;
  type?: string;
  is_valid?: boolean;
  scopes?: string[];
  granular_scopes?: { scope: string; target_ids?: string[] }[];
  expires_at?: number;
}

interface Page<T> {
  data: T[];
  paging?: { cursors?: { after?: string }; next?: string };
}

/** E.164 a partir do display_phone_number da Meta (já vem com DDI; só remove a formatação). */
export function displayToE164(display: string | undefined): string | null {
  const digits = (display ?? '').replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
}

/** Resposta da troca do código do Embedded Signup (docs/10 §13). */
export interface MetaCodeExchange {
  access_token: string;
  token_type?: string;
}

export class MetaClient {
  readonly http: GraphHttp;

  constructor(opts: GraphHttpOptions & { appId?: string }) {
    this.http = new GraphHttp(opts);
    this.appId = opts.appId;
    this.appSecret = opts.appSecret;
  }

  private readonly appId?: string;
  private readonly appSecret: string;

  /**
   * Operações com o token de um cliente/system user (nunca logado). `appSecret`: secret do app
   * dono do token quando não é o app da plataforma (cliente com app próprio) — o
   * `appsecret_proof` precisa ser calculado com ele.
   */
  withToken(accessToken: string, appSecret?: string): MetaAssetsApi {
    return new MetaAssetsApi(this.http, accessToken, appSecret);
  }

  /**
   * Embedded Signup: troca o código devolvido pelo FB.login (vale 5 min) pelo token de negócio do
   * cliente (business integration system user token). `GET /oauth/access_token?client_id&client_secret&code`,
   * sem redirect_uri (docs/10 §13). O client_secret vai na query, como a doc manda; a URL nunca é logada.
   */
  async exchangeCode(code: string): Promise<MetaCodeExchange> {
    if (!this.appId) throw new Error('META_APP_ID não configurado');
    const res = await this.http.request<MetaCodeExchange>(null, 'GET', '/oauth/access_token', {
      query: { client_id: this.appId, client_secret: this.appSecret, code },
    });
    if (!res.data?.access_token) throw new Error('Resposta da Meta sem access_token');
    return res.data;
  }

  /**
   * Inspeciona um token (escopos, validade, alvos). Usa o app access token (`app_id|app_secret`);
   * exige META_APP_ID configurado.
   */
  async debugToken(inputToken: string): Promise<MetaDebugToken> {
    if (!this.appId) throw new Error('META_APP_ID não configurado');
    const appToken = `${this.appId}|${this.appSecret}`;
    const res = await this.http.request<{ data: MetaDebugToken }>(appToken, 'GET', '/debug_token', {
      query: { input_token: inputToken },
    });
    return res.data.data;
  }
}

export class MetaAssetsApi {
  private readonly http: Pick<GraphHttp, 'request' | 'download'>;

  constructor(
    http: GraphHttp,
    private readonly token: string,
    appSecret?: string,
  ) {
    this.http = appSecret
      ? {
          request: (t, m, p, init = {}) => http.request(t, m, p, { ...init, appSecret }),
          download: (t, u, max) => http.download(t, u, max),
        }
      : http;
  }

  /**
   * Mensagem de atendimento (dentro da janela de 24 h; docs/10 §15). Destino: `to` (telefone) ou
   * `recipient` (BSUID), exatamente um. `replyTo` = wamid citado (`context.message_id`).
   */
  async sendMessage(phoneNumberId: string, input: SendMessageInput): Promise<SendMessageResult> {
    if (!input.to === !input.recipient) {
      throw new Error('Informe exatamente um destino: to (telefone) ou recipient (BSUID)');
    }
    const content: Record<string, unknown> =
      input.type === 'text'
        ? { text: { body: input.text, preview_url: input.previewUrl ?? false } }
        : input.type === 'audio'
          ? { audio: { id: input.mediaId } }
          : input.type === 'document'
            ? {
                document: {
                  id: input.mediaId,
                  ...(input.caption ? { caption: input.caption } : {}),
                  ...(input.filename ? { filename: input.filename } : {}),
                },
              }
            : {
                [input.type]: {
                  id: input.mediaId,
                  ...(input.caption ? { caption: input.caption } : {}),
                },
              };
    const res = await this.http.request<{
      contacts?: { wa_id?: string }[];
      messages?: { id: string; message_status?: string }[];
    }>(this.token, 'POST', `/${encodeURIComponent(phoneNumberId)}/messages`, {
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        ...(input.to ? { to: input.to } : { recipient: input.recipient }),
        type: input.type,
        ...content,
        ...(input.replyTo ? { context: { message_id: input.replyTo } } : {}),
      },
    });
    const msg = res.data.messages?.[0];
    if (!msg?.id) throw new Error('Resposta de envio sem messages[0].id');
    return {
      wamid: msg.id,
      messageStatus: msg.message_status,
      waId: res.data.contacts?.[0]?.wa_id,
    };
  }

  /** Marca a mensagem recebida (e as anteriores da conversa) como lida. */
  async markRead(phoneNumberId: string, wamid: string): Promise<void> {
    await this.http.request(this.token, 'POST', `/${encodeURIComponent(phoneNumberId)}/messages`, {
      body: { messaging_product: 'whatsapp', status: 'read', message_id: wamid },
    });
  }

  /** Sobe mídia para enviar depois pelo id (o id vale 30 dias). */
  async uploadMedia(
    phoneNumberId: string,
    file: { data: Buffer; mime: string; filename: string },
  ): Promise<{ id: string }> {
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', file.mime);
    form.set('file', new Blob([new Uint8Array(file.data)], { type: file.mime }), file.filename);
    const res = await this.http.request<{ id?: string }>(
      this.token,
      'POST',
      `/${encodeURIComponent(phoneNumberId)}/media`,
      { form },
    );
    if (!res.data.id) throw new Error('Upload de mídia sem id');
    return { id: res.data.id };
  }

  /** URL de download (vale 5 min) e dados da mídia. ID de webhook vale 7 dias. */
  async getMedia(
    mediaId: string,
  ): Promise<{ url: string; mimeType: string; sha256: string; fileSize: number }> {
    const res = await this.http.request<{
      url?: string;
      mime_type?: string;
      sha256?: string;
      file_size?: string | number;
    }>(this.token, 'GET', `/${encodeURIComponent(mediaId)}`);
    if (!res.data.url) throw new Error('Mídia sem url');
    return {
      url: res.data.url,
      mimeType: res.data.mime_type ?? 'application/octet-stream',
      sha256: res.data.sha256 ?? '',
      fileSize: Number(res.data.file_size ?? 0),
    };
  }

  downloadMedia(url: string, maxBytes: number): Promise<Buffer> {
    return this.http.download(this.token, url, maxBytes);
  }

  async getBusiness(businessId: string): Promise<MetaBusiness> {
    return (
      await this.http.request<MetaBusiness>(
        this.token,
        'GET',
        `/${encodeURIComponent(businessId)}`,
        {
          query: { fields: FIELDS.business.join(',') },
        },
      )
    ).data;
  }

  async getWaba(wabaId: string): Promise<MetaWaba> {
    return (
      await this.http.request<MetaWaba>(this.token, 'GET', `/${encodeURIComponent(wabaId)}`, {
        query: { fields: FIELDS.waba.join(',') },
      })
    ).data;
  }

  async getPhoneNumber(phoneNumberId: string): Promise<MetaPhoneNumber> {
    return (
      await this.http.request<MetaPhoneNumber>(
        this.token,
        'GET',
        `/${encodeURIComponent(phoneNumberId)}`,
        { query: { fields: FIELDS.phoneNumber.join(',') } },
      )
    ).data;
  }

  /** Lista todos os números da WABA (segue a paginação por cursor, até 20 páginas). */
  async listPhoneNumbers(wabaId: string): Promise<MetaPhoneNumber[]> {
    const out: MetaPhoneNumber[] = [];
    let after: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await this.http.request<Page<MetaPhoneNumber>>(
        this.token,
        'GET',
        `/${encodeURIComponent(wabaId)}/phone_numbers`,
        { query: { fields: FIELDS.phoneNumber.join(','), limit: 100, after } },
      );
      out.push(...(res.data.data ?? []));
      after = res.data.paging?.cursors?.after;
      if (!res.data.paging?.next || !after) break;
    }
    return out;
  }

  /**
   * Inscreve o app nos webhooks da WABA. Com `override`, os campos que aceitam desvio (messages e
   * afins) vão para `callbackUri` em vez da URL do app; sem ele, um desvio existente é removido.
   * docs/10-meta-referencia.md §14.
   */
  async subscribeApp(
    wabaId: string,
    override?: { callbackUri: string; verifyToken: string },
  ): Promise<boolean> {
    const res = await this.http.request<{ success?: boolean }>(
      this.token,
      'POST',
      `/${encodeURIComponent(wabaId)}/subscribed_apps`,
      override
        ? {
            body: {
              override_callback_uri: override.callbackUri,
              verify_token: override.verifyToken,
            },
          }
        : undefined,
    );
    return res.data.success === true;
  }

  async listSubscribedApps(wabaId: string): Promise<unknown[]> {
    const res = await this.http.request<Page<unknown>>(
      this.token,
      'GET',
      `/${encodeURIComponent(wabaId)}/subscribed_apps`,
    );
    return res.data.data ?? [];
  }

  // ---------------------------------------------------------------- registro de número (§10)

  /** §10.1 — cria o número (não verificado) na WABA. `phoneNumber` = número nacional, sem DDI. */
  async addPhoneNumber(
    wabaId: string,
    input: { cc: string; phoneNumber: string; verifiedName: string },
  ): Promise<{ id: string }> {
    const res = await this.http.request<{ id: string }>(
      this.token,
      'POST',
      `/${encodeURIComponent(wabaId)}/phone_numbers`,
      {
        body: { cc: input.cc, phone_number: input.phoneNumber, verified_name: input.verifiedName },
      },
    );
    return { id: String(res.data.id) };
  }

  /** §10.2 — pede o código por SMS ou voz (parâmetros em query, como no guia oficial). */
  async requestCode(
    phoneNumberId: string,
    input: { method: 'SMS' | 'VOICE'; language: string },
  ): Promise<boolean> {
    const res = await this.http.request<{ success?: boolean }>(
      this.token,
      'POST',
      `/${encodeURIComponent(phoneNumberId)}/request_code`,
      { query: { code_method: input.method, language: input.language } },
    );
    return res.data.success === true;
  }

  /** §10.3 — confirma o código (só dígitos, sem hífen). */
  async verifyCode(phoneNumberId: string, code: string): Promise<boolean> {
    const res = await this.http.request<{ success?: boolean }>(
      this.token,
      'POST',
      `/${encodeURIComponent(phoneNumberId)}/verify_code`,
      { query: { code: code.replace(/\D/g, '') } },
    );
    return res.data.success === true;
  }

  /** §10.4 — registra na Cloud API. O PIN de 6 dígitos continua obrigatório (mesmo em depreciação). */
  async registerPhone(
    phoneNumberId: string,
    pin: string,
    dataLocalizationRegion?: string,
  ): Promise<boolean> {
    const res = await this.http.request<{ success?: boolean }>(
      this.token,
      'POST',
      `/${encodeURIComponent(phoneNumberId)}/register`,
      {
        body: {
          messaging_product: 'whatsapp',
          pin,
          ...(dataLocalizationRegion ? { data_localization_region: dataLocalizationRegion } : {}),
        },
      },
    );
    return res.data.success === true;
  }

  /** §10.5 — desregistra (não apaga o número; apagar só pelo WhatsApp Manager). */
  async deregisterPhone(phoneNumberId: string): Promise<boolean> {
    const res = await this.http.request<{ success?: boolean }>(
      this.token,
      'POST',
      `/${encodeURIComponent(phoneNumberId)}/deregister`,
    );
    return res.data.success === true;
  }

  // ---------------------------------------------------------------- templates (§11)

  /** §11.1 — cria e submete à revisão. `category` devolvida é a atribuída pela Meta. */
  async createTemplate(
    wabaId: string,
    input: CreateTemplateInput,
  ): Promise<{ id: string; status?: string; category?: string }> {
    const res = await this.http.request<{ id: string; status?: string; category?: string }>(
      this.token,
      'POST',
      `/${encodeURIComponent(wabaId)}/message_templates`,
      {
        body: {
          name: input.name,
          language: input.language,
          category: input.category,
          ...(input.parameterFormat ? { parameter_format: input.parameterFormat } : {}),
          components: input.components,
        },
      },
    );
    return { ...res.data, id: String(res.data.id) };
  }

  /** §11.3 — todos os templates da WABA (paginação por cursor, até 50 páginas de 100). */
  async listTemplates(wabaId: string): Promise<MetaTemplate[]> {
    const out: MetaTemplate[] = [];
    let after: string | undefined;
    for (let page = 0; page < 50; page++) {
      const res = await this.http.request<Page<MetaTemplate>>(
        this.token,
        'GET',
        `/${encodeURIComponent(wabaId)}/message_templates`,
        { query: { fields: FIELDS.template.join(','), limit: 100, after } },
      );
      out.push(...(res.data.data ?? []));
      after = res.data.paging?.cursors?.after;
      if (!res.data.paging?.next || !after) break;
    }
    return out;
  }

  /** §11.4 — apaga UM template (hsm_id + name); só `name` apagaria todos os idiomas. */
  async deleteTemplate(wabaId: string, input: { name: string; hsmId: string }): Promise<boolean> {
    const res = await this.http.request<{ success?: boolean }>(
      this.token,
      'DELETE',
      `/${encodeURIComponent(wabaId)}/message_templates`,
      { query: { hsm_id: input.hsmId, name: input.name } },
    );
    return res.data.success === true;
  }

  /**
   * Envia um template (docs/10-meta-referencia.md §8 e §12). Sucesso = **aceito** pela Meta, não
   * entregue: o status chega por webhook. Um timeout aqui é ambíguo (MetaNetworkError.ambiguous) e
   * nunca deve ser repetido automaticamente.
   */
  async sendTemplate(phoneNumberId: string, input: SendTemplateInput): Promise<SendMessageResult> {
    const res = await this.http.request<{
      contacts?: { input?: string; wa_id?: string }[];
      messages?: { id: string; message_status?: string }[];
    }>(this.token, 'POST', `/${encodeURIComponent(phoneNumberId)}/messages`, {
      body: {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: input.to,
        type: 'template',
        template: {
          name: input.name,
          language: { code: input.language },
          ...(templateComponents(input).length ? { components: templateComponents(input) } : {}),
        },
      },
    });
    const msg = res.data.messages?.[0];
    if (!msg?.id) throw new Error('Resposta de envio sem messages[0].id');
    return {
      wamid: msg.id,
      messageStatus: msg.message_status,
      waId: res.data.contacts?.[0]?.wa_id,
    };
  }
}

/** Mensagem de atendimento (docs/10 §15). */
export type SendMessageInput = { to?: string; recipient?: string; replyTo?: string } & (
  | { type: 'text'; text: string; previewUrl?: boolean }
  | { type: 'image' | 'video'; mediaId: string; caption?: string }
  | { type: 'document'; mediaId: string; caption?: string; filename?: string }
  | { type: 'audio'; mediaId: string }
);

/**
 * Template com variáveis no corpo, mídia no cabeçalho (por link) e botões de link com variável ou de
 * copiar código (docs/10 §12 e §12.1). Variável no cabeçalho de texto, carrossel e oferta: ⚠️ a validar.
 */
export interface SendTemplateInput {
  /** E.164 com "+" (recomendação da Meta). */
  to: string;
  name: string;
  language: string;
  /** Em ordem ({{1}}, {{2}}…) ou nomeados (`name` = parameter_name). */
  bodyParameters: { name?: string; text: string }[];
  /** Mídia do cabeçalho: objeto de mídia com `link` (a Meta aceita `id` ou `link`). */
  header?: { type: 'image' | 'video' | 'document'; link: string };
  /** Botões com parâmetro; `index` é a posição do botão no template. */
  buttons?: (
    | { subType: 'url'; index: number; text: string }
    | { subType: 'copy_code'; index: number; couponCode: string }
  )[];
}

/** `template.components` do envio, na ordem cabeçalho, corpo, botões. */
export function templateComponents(input: SendTemplateInput): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  if (input.header) {
    out.push({
      type: 'header',
      parameters: [{ type: input.header.type, [input.header.type]: { link: input.header.link } }],
    });
  }
  if (input.bodyParameters.length) {
    out.push({
      type: 'body',
      parameters: input.bodyParameters.map((p) => ({
        type: 'text',
        ...(p.name ? { parameter_name: p.name } : {}),
        text: p.text,
      })),
    });
  }
  for (const b of input.buttons ?? []) {
    out.push(
      b.subType === 'url'
        ? {
            type: 'button',
            sub_type: 'url',
            index: String(b.index),
            parameters: [{ type: 'text', text: b.text }],
          }
        : {
            type: 'button',
            sub_type: 'copy_code',
            index: String(b.index),
            parameters: [{ type: 'coupon_code', coupon_code: b.couponCode }],
          },
    );
  }
  return out;
}

export interface SendMessageResult {
  wamid: string;
  /** `accepted` | `held_for_quality_assessment` (pacing); opcional. */
  messageStatus?: string;
  waId?: string;
}
