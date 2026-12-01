import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppError } from '../common/http';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { TwilioApiError, TwilioClient } from './twilio';

/** Caminhos públicos dos webhooks de voz (fora do prefixo /api/v1, como /webhooks/meta). */
export const TWILIO_VOICE_PATH = '/webhooks/twilio/voice';
export const TWILIO_CODE_PATH = '/webhooks/twilio/voice/code';

/** Acesso à conta Twilio do operador (credenciais no .env: deploy/set-twilio.sh). */
@Injectable()
export class TwilioService {
  private cached?: TwilioClient;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get configured(): boolean {
    return Boolean(this.config.TWILIO_ACCOUNT_SID && this.config.TWILIO_AUTH_TOKEN);
  }

  client(): TwilioClient {
    const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token } = this.config;
    if (!sid || !token) {
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'twilio_not_configured',
        'A conta da Twilio não está configurada (deploy/set-twilio.sh)',
      );
    }
    this.cached ??= new TwilioClient({
      accountSid: sid,
      authToken: token,
      baseUrl: this.config.TWILIO_API_BASE_URL,
    });
    return this.cached;
  }

  /** URL pública que a Twilio chama quando o número recebe ligação. */
  voiceUrl(): string {
    return `${this.publicBase()}${TWILIO_VOICE_PATH}`;
  }

  codeUrl(requestId: string): string {
    return `${this.publicBase()}${TWILIO_CODE_PATH}?r=${requestId}`;
  }

  publicBase(): string {
    const base = this.config.PUBLIC_BASE_URL;
    if (!base) {
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'public_url_missing',
        'PUBLIC_BASE_URL não configurada: a Twilio precisa de uma URL pública para avisar das ligações',
      );
    }
    return base.replace(/\/+$/, '');
  }

  /** Converte erro da Twilio em erro do painel (mensagem dela, sem credenciais). */
  error(err: unknown): AppError {
    if (err instanceof AppError) return err;
    if (err instanceof TwilioApiError) {
      const status =
        err.status === 401 || err.status === 403
          ? HttpStatus.BAD_GATEWAY
          : err.status === 404
            ? HttpStatus.NOT_FOUND
            : HttpStatus.UNPROCESSABLE_ENTITY;
      return new AppError(status, 'twilio_error', `Twilio: ${err.message}`, {
        twilioCode: err.code ?? null,
        httpStatus: err.status,
      });
    }
    return new AppError(
      HttpStatus.BAD_GATEWAY,
      'twilio_unreachable',
      `Falha ao falar com a Twilio: ${(err as Error).message}`,
    );
  }
}
