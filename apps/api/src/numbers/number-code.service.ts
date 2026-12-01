import { type DbHandle, numberCodeRequests, numberInventory, orm } from '@bm/db';
import { encryptSecret, type KeyProvider, maskPhone } from '@bm/shared';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { RequestContext } from '../common/request-context';
import { DB, KEY_PROVIDER } from '../core/tokens';
import { NumbersService } from './numbers.service';
import { extractCode, twiml } from './twilio';
import { TwilioService } from './twilio.service';

const { and, desc, eq, gt } = orm;

/** A Meta repete o código; cada tentativa é um <Gather> de fala. */
const MAX_ATTEMPTS = 3;

/**
 * Atende a ligação da Meta no número da Twilio, reconhece o código falado e conclui a verificação
 * e o registro do número na Meta (passos 3 e 4) sem operador. Ligação sem pedido em aberto é
 * recusada (<Reject/>, sem custo de atendimento).
 */
@Injectable()
export class NumberCodeService {
  private readonly logger = new Logger('NumberCode');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    private readonly numbers: NumbersService,
    private readonly twilio: TwilioService,
  ) {}

  /** Ligação chegando no número (webhook de voz). Devolve o TwiML. */
  async incomingCall(params: Record<string, string>): Promise<string> {
    const to = params.To ?? '';
    const callSid = params.CallSid ?? '';
    const [req] = await this.handle.db
      .select({ id: numberCodeRequests.id, language: numberCodeRequests.language })
      .from(numberCodeRequests)
      .innerJoin(numberInventory, eq(numberInventory.id, numberCodeRequests.inventoryId))
      .where(
        and(
          eq(numberInventory.phoneE164, to),
          eq(numberCodeRequests.status, 'waiting'),
          gt(numberCodeRequests.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(numberCodeRequests.createdAt))
      .limit(1);
    if (!req || !callSid) {
      this.logger.log(`ligação recusada para ${maskPhone(to)}: nenhum código em espera`);
      return twiml.reject();
    }
    await this.handle.db
      .update(numberCodeRequests)
      .set({ status: 'listening', callSid, updatedAt: new Date() })
      .where(eq(numberCodeRequests.id, req.id));
    return twiml.gather(this.twilio.codeUrl(req.id), req.language);
  }

  /** Resultado de um <Gather>: tenta tirar o código; senão ouve de novo (até MAX_ATTEMPTS). */
  async speechResult(requestId: string, params: Record<string, string>): Promise<string> {
    const [req] = await this.handle.db
      .select()
      .from(numberCodeRequests)
      .where(
        and(
          eq(numberCodeRequests.id, requestId),
          eq(numberCodeRequests.status, 'listening'),
          eq(numberCodeRequests.callSid, params.CallSid ?? ''),
        ),
      );
    if (!req) return twiml.hangup();

    const attempts = req.attempts + 1;
    const code = extractCode(params.SpeechResult);
    if (!code) {
      const giveUp = attempts >= MAX_ATTEMPTS;
      await this.handle.db
        .update(numberCodeRequests)
        .set({
          attempts,
          updatedAt: new Date(),
          ...(giveUp
            ? { status: 'failed' as const, error: 'Não foi possível entender o código na ligação' }
            : {}),
        })
        .where(eq(numberCodeRequests.id, req.id));
      return giveUp ? twiml.hangup() : twiml.gather(this.twilio.codeUrl(req.id), req.language);
    }

    const codeEnc = await encryptSecret(code, this.keys);
    const [claimed] = await this.handle.db
      .update(numberCodeRequests)
      .set({ status: 'captured', attempts, codeEnc, keyId: this.keys.keyId, updatedAt: new Date() })
      .where(and(eq(numberCodeRequests.id, req.id), eq(numberCodeRequests.status, 'listening')))
      .returning({ id: numberCodeRequests.id });
    if (!claimed) return twiml.hangup();

    // Passos 3 e 4 na Meta. Feito antes de desligar: são duas chamadas curtas e o resultado fica
    // gravado no pedido (o painel acompanha pelo tenantNumber).
    const ctx: RequestContext = { requestId: `twilio:${req.callSid ?? ''}` };
    let error: string | null = null;
    try {
      await this.numbers.verifyCode(req.tenantId, req.phoneNumberId, code, ctx);
      await this.numbers.register(req.tenantId, req.phoneNumberId, ctx);
    } catch (err) {
      error = (err as Error).message.slice(0, 500);
      this.logger.warn(`código capturado, mas a Meta recusou: ${error}`);
    }
    await this.handle.db
      .update(numberCodeRequests)
      .set({ status: error ? 'failed' : 'verified', error, updatedAt: new Date() })
      .where(eq(numberCodeRequests.id, req.id));
    return twiml.hangup();
  }
}
