import { describe, expect, it } from 'vitest';
import { mergeNeeds, paramsErrors, templateNeeds } from './templates';

const rich = {
  category: 'MARKETING',
  components: [
    { type: 'HEADER', format: 'IMAGE' },
    { type: 'BODY', text: 'Oi {{1}}' },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'COPY_CODE', text: 'Copiar código' },
        { type: 'URL', text: 'Comprar', url: 'https://loja.com/p/{{1}}' },
      ],
    },
  ],
};

describe('o que o modelo pede (f1-07)', () => {
  it('mídia, botão de link com variável e cupom', () => {
    const n = templateNeeds(rich);
    expect(n).toMatchObject({
      headerMedia: 'image',
      copyCode: 0,
      urlButtons: [{ index: 1, text: 'Comprar' }],
    });
    expect(Object.keys(paramsErrors(n, {})).sort()).toEqual([
      'buttonUrl.1',
      'couponCode',
      'headerMediaLink',
    ]);
    expect(paramsErrors(n, { headerMediaLink: 'http://x.com/a.jpg' }).headerMediaLink).toMatch(
      /https/,
    );
    expect(
      paramsErrors(n, {
        headerMediaLink: 'https://cdn.loja.com/a.jpg',
        buttonUrl: { '1': { source: 'fixed', value: 'tenis' } },
        couponCode: 'NATAL20',
      }),
    ).toEqual({});
  });

  it('recusa o que o servidor recusa e junta A/B', () => {
    expect(
      templateNeeds({
        category: 'MARKETING',
        components: [
          { type: 'HEADER', format: 'TEXT', text: 'Oi {{1}}' },
          { type: 'BODY', text: 'x' },
        ],
      }).unsupported,
    ).toMatch(/Cabeçalho com variável/);
    const plain = templateNeeds({
      category: 'MARKETING',
      components: [{ type: 'BODY', text: 'x' }],
    });
    expect(mergeNeeds(plain, templateNeeds(rich)).headerMedia).toBe('image');
  });
});
