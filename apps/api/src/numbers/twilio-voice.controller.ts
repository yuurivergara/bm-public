import {
  Body,
  Controller,
  Headers,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../auth/decorators';
import { AppError } from '../common/http';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { NumberCodeService } from './number-code.service';
import { twiml, verifyTwilioSignature } from './twilio';
import { TwilioService } from './twilio.service';

/**
 * Webhooks de voz da Twilio (números do estoque). Autenticados pela X-Twilio-Signature, calculada
 * sobre a URL pública (PUBLIC_BASE_URL + caminho e query exatos) e os parâmetros do POST.
 */
@Controller('webhooks/twilio/voice')
@Public()
export class TwilioVoiceController {
  private readonly logger = new Logger('TwilioVoice');

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly twilio: TwilioService,
    private readonly codes: NumberCodeService,
  ) {}

  @Post()
  async incoming(
    @Req() req: FastifyRequest,
    @Body() body: unknown,
    @Headers('x-twilio-signature') signature: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const params = this.authenticate(req, body, signature);
    return reply
      .status(200)
      .type('text/xml')
      .send(await this.codes.incomingCall(params));
  }

  @Post('code')
  async code(
    @Req() req: FastifyRequest,
    @Query('r') requestId: string | undefined,
    @Body() body: unknown,
    @Headers('x-twilio-signature') signature: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    const params = this.authenticate(req, body, signature);
    const valid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(
      requestId ?? '',
    );
    const xml = valid ? await this.codes.speechResult(requestId as string, params) : twiml.hangup();
    return reply.status(200).type('text/xml').send(xml);
  }

  private authenticate(req: FastifyRequest, body: unknown, signature: string | undefined) {
    const token = this.config.TWILIO_AUTH_TOKEN;
    if (!token) {
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'twilio_not_configured',
        'TWILIO_AUTH_TOKEN não configurado',
      );
    }
    const params: Record<string, string> = {};
    if (body && typeof body === 'object') {
      for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
        if (typeof v === 'string') params[k] = v;
      }
    }
    const url = `${this.twilio.publicBase()}${req.url}`;
    if (
      params.AccountSid !== this.config.TWILIO_ACCOUNT_SID ||
      !verifyTwilioSignature(token, url, params, signature)
    ) {
      this.logger.warn('webhook Twilio com assinatura ausente ou inválida');
      throw new AppError(HttpStatus.FORBIDDEN, 'invalid_signature', 'Assinatura inválida');
    }
    return params;
  }
}
