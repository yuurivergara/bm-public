import { describe, expect, it } from 'vitest';
import { money, type PublicPlan, planLines } from './Pricing';

const plan: PublicPlan = {
  id: '1',
  code: 'start',
  name: 'Start',
  description: null,
  priceMillis: 197_000,
  messagePriceMillis: 85,
  aiCreditsMonthly: 500,
  limits: { numbers: 1, users: 3, foo: 9 },
};

describe('preços do site', () => {
  it('formata reais, com a 3ª casa só quando existe', () => {
    expect(money(197_000)).toBe('R$ 197,00');
    expect(money(85, true)).toBe('R$ 0,085');
    expect(money(90, true)).toBe('R$ 0,09');
    expect(money(1_234_500)).toBe('R$ 1.234,50');
  });
  it('linhas do plano: limites conhecidos (singular/plural), preço por mensagem e IA', () => {
    expect(planLines(plan)).toEqual([
      'Até 1 número de WhatsApp',
      'Até 3 usuários',
      'R$ 0,085 por mensagem enviada',
      '500 créditos de IA por mês',
    ]);
  });
});
