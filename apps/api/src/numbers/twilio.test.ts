import { describe, expect, it } from 'vitest';
import { extractCode, twilioSignature, verifyTwilioSignature } from './twilio';

describe('assinatura X-Twilio-Signature', () => {
  // Exemplo da documentação oficial (twilio.com/docs/usage/security)
  const url = 'https://example.com/myapp.php?foo=1&bar=2';
  const params = {
    CallSid: 'CA1234567890ABCDE',
    Caller: '+14158675310',
    Digits: '1234',
    From: '+14158675310',
    To: '+18005551212',
  };

  it('bate com o exemplo da documentação', () => {
    expect(twilioSignature('12345', url, params)).toBe('L/OH5YylLD5NRKLltdqwSvS0BnU=');
  });

  it('recusa assinatura ausente, de outra URL ou com parâmetro alterado', () => {
    const sig = twilioSignature('12345', url, params);
    expect(verifyTwilioSignature('12345', url, params, sig)).toBe(true);
    expect(verifyTwilioSignature('12345', url, params, undefined)).toBe(false);
    expect(verifyTwilioSignature('12345', `${url}&x=1`, params, sig)).toBe(false);
    expect(verifyTwilioSignature('12345', url, { ...params, Digits: '9' }, sig)).toBe(false);
    expect(verifyTwilioSignature('outro', url, params, sig)).toBe(false);
  });
});

describe('extractCode (código falado na ligação da Meta)', () => {
  it.each([
    ['Seu código do WhatsApp é 1 2 3 4 5 6', '123456'],
    ['123-456', '123456'],
    ['um dois três quatro cinco seis', '123456'],
    ['your code is one two three four five six', '123456'],
    ['meia sete oito, nove zero um', '678901'],
    ['123456 repito 123456', '123456'],
    ['123456 repito 123', '123456'],
  ])('%s → %s', (speech, code) => {
    expect(extractCode(speech)).toBe(code);
  });

  it.each([[undefined], [''], ['não entendi'], ['1 2 3 4 5'], ['123456 repito 654321']])(
    'sem código confiável: %s',
    (speech) => {
      expect(extractCode(speech)).toBeUndefined();
    },
  );
});
