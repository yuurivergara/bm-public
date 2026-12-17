import { describe, expect, it } from 'vitest';
import { estimateCampaignCost, formatMillis, parseReais } from './billing';

describe('cobrança', () => {
  it('formata millis em reais, arredondando para centavos', () => {
    expect(formatMillis(1234567)).toBe('R$ 1.234,57');
    expect(formatMillis(0)).toBe('R$ 0,00');
    expect(formatMillis(85)).toBe('R$ 0,09');
    expect(formatMillis(-5000)).toBe('-R$ 5,00');
  });
  it('lê valores digitados em reais', () => {
    expect(parseReais('12,50')).toBe(12500);
    expect(parseReais('R$ 1.234,5')).toBe(1234500);
    expect(parseReais('0,085')).toBe(85);
    expect(parseReais('abc')).toBeNull();
    expect(parseReais('')).toBeNull();
  });
  it('estima o custo do disparo', () => {
    expect(estimateCampaignCost(10_000, 85)).toBe(850_000);
    expect(estimateCampaignCost(-3, 85)).toBe(0);
  });
});
