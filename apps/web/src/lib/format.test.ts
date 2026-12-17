import { describe, expect, it } from 'vitest';
import { cleanPhoneInput, formatMaskedPhone, formatPhone, plural, slugify } from './format';

describe('telefones', () => {
  it('formata E.164 brasileiro (celular e fixo)', () => {
    expect(formatPhone('+5511987654321')).toBe('+55 (11) 98765-4321');
    expect(formatPhone('+551133334444')).toBe('+55 (11) 3333-4444');
  });

  it('mostra a máscara da API com pontos, sem revelar dígitos', () => {
    // maskPhone da API: 6 primeiros caracteres + **** + 4 últimos
    expect(formatMaskedPhone('+55119****4321')).toBe('+55 (11) 9••••-4321');
    expect(formatPhone('+55119****4321')).toBe('+55 (11) 9••••-4321');
    expect(formatMaskedPhone('+1555****1234')).toBe('+1555••••1234');
    expect(formatMaskedPhone('****')).toBe('••••');
  });

  it('outros países e vazios', () => {
    expect(formatPhone('+14155552671')).toBe('+14155552671');
    expect(formatPhone(null)).toBe('—');
  });

  it('limpa a digitação mantendo o +', () => {
    expect(cleanPhoneInput('(11) 98765-4321')).toBe('11987654321');
    expect(cleanPhoneInput(' +55 11 98765 4321')).toBe('+5511987654321');
  });
});

describe('textos', () => {
  it('plural', () => {
    expect(plural(1, 'contato')).toBe('1 contato');
    expect(plural(1500, 'contato')).toBe('1.500 contatos');
  });

  it('slugify gera nomes técnicos válidos', () => {
    expect(slugify('Promoção de Natal!')).toBe('promocao_de_natal');
    expect(slugify('  Cidade / UF ')).toBe('cidade_uf');
  });
});

describe('formatMillis', () => {
  it('reais a partir de milésimos', async () => {
    const { formatMillis } = await import('./format');
    expect(formatMillis(1_234_567)).toBe('R$ 1.234,57');
    expect(formatMillis(85, true)).toBe('R$ 0,085');
    expect(formatMillis(-20_000)).toBe('-R$ 20,00');
    expect(formatMillis(null)).toBe('—');
  });
});

describe('parseReais', () => {
  it('lê reais digitados', async () => {
    const { parseReais } = await import('./format');
    expect(parseReais('12,50')).toBe(12_500);
    expect(parseReais('R$ 1.234,5')).toBe(1_234_500);
    expect(parseReais('0,085')).toBe(85);
    expect(parseReais('-20')).toBe(-20_000);
    expect(parseReais('- R$ 3,00')).toBe(-3_000);
    expect(parseReais('abc')).toBeNull();
    expect(parseReais('')).toBeNull();
  });
});
