import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Cliente mínimo da API REST da Twilio (2010-04-01), sem SDK: busca, compra, reapontamento e
 * cancelamento de números, mais a validação da assinatura dos webhooks de voz.
 * Referência: docs/11-provedores-de-numeros.md §Twilio.
 */

export class TwilioApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'TwilioApiError';
  }
}

export interface AvailableNumber {
  phoneNumber: string;
  friendlyName?: string;
  locality?: string | null;
  region?: string | null;
  addressRequirements?: string;
  voice: boolean;
  sms: boolean;
}

export interface IncomingNumber {
  sid: string;
  phoneNumber: string;
  voiceUrl?: string | null;
}

export interface TwilioOptions {
  accountSid: string;
  authToken: string;
  baseUrl: string;
  timeoutMs?: number;
}

type Params = Record<string, string | undefined>;

export class TwilioClient {
  constructor(private readonly opts: TwilioOptions) {}

  private url(path: string, query?: Params) {
    const u = new URL(
      `/2010-04-01/Accounts/${this.opts.accountSid}${path}`,
      this.opts.baseUrl.endsWith('/') ? this.opts.baseUrl : `${this.opts.baseUrl}/`,
    );
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined) u.searchParams.set(k, v);
    return u;
  }

  private async call<T>(
    method: string,
    path: string,
    opts: { query?: Params; form?: Params } = {},
  ) {
    const auth = Buffer.from(`${this.opts.accountSid}:${this.opts.authToken}`).toString('base64');
    const body = opts.form
      ? new URLSearchParams(
          Object.entries(opts.form).filter((e): e is [string, string] => e[1] !== undefined),
        )
      : undefined;
    const res = await fetch(this.url(path, opts.query), {
      method,
      headers: {
        authorization: `Basic ${auth}`,
        accept: 'application/json',
        ...(body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body,
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 15_000),
    });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      // corpo não-JSON: cai no erro genérico abaixo
    }
    if (!res.ok) {
      throw new TwilioApiError(
        res.status,
        typeof json.code === 'number' ? json.code : undefined,
        typeof json.message === 'string' ? json.message : `Twilio respondeu HTTP ${res.status}`,
      );
    }
    return json as T;
  }

  /**
   * Números locais (fixos) com voz à venda no país. `AreaCode`/`InRegion` da Twilio só valem para
   * EUA/Canadá: o DDD brasileiro é filtrado aqui, pelo prefixo do E.164.
   */
  async searchLocal(
    country: string,
    filter: { areaCode?: string; limit?: number } = {},
  ): Promise<AvailableNumber[]> {
    const r = await this.call<{ available_phone_numbers?: RawAvailable[] }>(
      'GET',
      `/AvailablePhoneNumbers/${country}/Local.json`,
      {
        query: {
          VoiceEnabled: 'true',
          PageSize: filter.areaCode ? '1000' : String(filter.limit ?? 50),
        },
      },
    );
    const prefix = filter.areaCode ? `+55${filter.areaCode}` : '';
    return (r.available_phone_numbers ?? [])
      .filter((n) => n.phone_number.startsWith(prefix))
      .slice(0, filter.limit ?? 50)
      .map((n) => ({
        phoneNumber: n.phone_number,
        friendlyName: n.friendly_name,
        locality: n.locality ?? null,
        region: n.region ?? null,
        addressRequirements: n.address_requirements,
        voice: n.capabilities?.voice ?? false,
        sms: n.capabilities?.sms ?? false,
      }));
  }

  /** Compra o número e já aponta o webhook de voz para a plataforma. */
  async buy(input: {
    phoneNumber: string;
    voiceUrl: string;
    friendlyName?: string;
    bundleSid?: string;
    addressSid?: string;
  }): Promise<IncomingNumber> {
    const r = await this.call<RawIncoming>('POST', '/IncomingPhoneNumbers.json', {
      form: {
        PhoneNumber: input.phoneNumber,
        VoiceUrl: input.voiceUrl,
        VoiceMethod: 'POST',
        FriendlyName: input.friendlyName,
        BundleSid: input.bundleSid,
        AddressSid: input.addressSid,
      },
    });
    return incoming(r);
  }

  /** Número já comprado na conta (para importar ao estoque). */
  async findOwned(phoneNumber: string): Promise<IncomingNumber | undefined> {
    const r = await this.call<{ incoming_phone_numbers?: RawIncoming[] }>(
      'GET',
      '/IncomingPhoneNumbers.json',
      { query: { PhoneNumber: phoneNumber } },
    );
    const found = r.incoming_phone_numbers?.find((n) => n.phone_number === phoneNumber);
    return found ? incoming(found) : undefined;
  }

  async setVoiceUrl(sid: string, voiceUrl: string): Promise<IncomingNumber> {
    return incoming(
      await this.call<RawIncoming>('POST', `/IncomingPhoneNumbers/${sid}.json`, {
        form: { VoiceUrl: voiceUrl, VoiceMethod: 'POST' },
      }),
    );
  }

  /** Cancela (libera) o número na Twilio. Depois disso ele pode ir para outra pessoa. */
  async release(sid: string): Promise<void> {
    await this.call<void>('DELETE', `/IncomingPhoneNumbers/${sid}.json`);
  }
}

interface RawAvailable {
  phone_number: string;
  friendly_name?: string;
  locality?: string | null;
  region?: string | null;
  address_requirements?: string;
  capabilities?: Record<string, boolean>;
}
interface RawIncoming {
  sid: string;
  phone_number: string;
  voice_url?: string | null;
}
const incoming = (r: RawIncoming): IncomingNumber => ({
  sid: r.sid,
  phoneNumber: r.phone_number,
  voiceUrl: r.voice_url ?? null,
});

/**
 * Assinatura X-Twilio-Signature: HMAC-SHA1 com o Auth Token sobre a URL completa chamada pela
 * Twilio seguida dos parâmetros do POST em ordem alfabética (nome + valor), em base64.
 */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>) {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

export function verifyTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | undefined,
): boolean {
  if (!signature) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const got = Buffer.from(signature);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

const DIGIT_WORDS: Record<string, string> = {
  zero: '0',
  um: '1',
  uma: '1',
  dois: '2',
  duas: '2',
  tres: '3',
  quatro: '4',
  cinco: '5',
  seis: '6',
  meia: '6',
  sete: '7',
  oito: '8',
  nove: '9',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  oh: '0',
};

/**
 * Tira o código de 6 dígitos do texto reconhecido na ligação da Meta. Aceita algarismos e números
 * por extenso (pt/en), ignora pontuação e separadores. A Meta repete o código: quando o texto traz
 * mais de 6 dígitos, as repetições precisam bater com os 6 primeiros.
 */
export function extractCode(speech: string | undefined): string | undefined {
  if (!speech) return undefined;
  const words = speech
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  let digits = '';
  for (const w of words) {
    if (/^\d+$/.test(w)) digits += w;
    else if (DIGIT_WORDS[w]) digits += DIGIT_WORDS[w];
  }
  if (digits.length < 6) return undefined;
  const code = digits.slice(0, 6);
  for (let i = 6; i + 6 <= digits.length; i += 6) {
    if (digits.slice(i, i + 6) !== code) return undefined;
  }
  return code;
}

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const twiml = {
  reject: () => '<?xml version="1.0" encoding="UTF-8"?><Response><Reject/></Response>',
  hangup: () => '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>',
  /**
   * Ouve a fala (o código lido pela Meta) e manda o texto reconhecido para `action`. O modelo
   * `phone_call` é o que a Twilio lista com pt-BR; com `speechModel` o `speechTimeout` precisa ser
   * inteiro ("auto" pararia na primeira pausa entre os dígitos).
   */
  gather: (action: string, language: string) =>
    `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" language="${xmlEscape(
      language,
    )}" speechModel="phone_call" speechTimeout="3" timeout="15" profanityFilter="false" hints="0,1,2,3,4,5,6,7,8,9" actionOnEmptyResult="true" action="${xmlEscape(
      action,
    )}" method="POST"/></Response>`,
};
