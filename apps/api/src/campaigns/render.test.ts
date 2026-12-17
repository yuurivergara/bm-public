import { templateComponents } from '@bm/meta-client';
import { describe, expect, it } from 'vitest';
import { analyzeTemplate, paramsErrors, resolveParams } from './render';

const rich = [
  { type: 'HEADER', format: 'IMAGE' },
  { type: 'BODY', text: 'Oi {{1}}, seu cupom chegou.' },
  {
    type: 'BUTTONS',
    buttons: [
      { type: 'COPY_CODE', example: 'NATAL20' },
      { type: 'URL', text: 'Comprar', url: 'https://loja.com/p/{{1}}' },
      { type: 'QUICK_REPLY', text: 'Não quero receber' },
    ],
  },
];
const contact = { name: 'Ana', attributes: { produto: 'tênis azul' } };

describe('modelos ricos (f1-07)', () => {
  it('identifica mídia no cabeçalho, botão de link com variável e cupom', () => {
    const a = analyzeTemplate(rich, 'POSITIONAL', 'MARKETING');
    expect(a).toMatchObject({ headerMedia: 'image', urlButtons: [1], copyCode: 0 });
    expect(a.unsupported).toBeUndefined();
  });

  it('recusa o que ainda não tem envio validado', () => {
    const tv = analyzeTemplate(
      [
        { type: 'HEADER', format: 'TEXT', text: 'Oi {{1}}' },
        { type: 'BODY', text: 'x' },
      ],
      'POSITIONAL',
    );
    expect(tv.unsupported).toMatch(/Cabeçalho com variável/);
    expect(
      analyzeTemplate([{ type: 'BODY', text: 'x' }, { type: 'CAROUSEL' }], null).unsupported,
    ).toMatch(/carrossel/);
    expect(
      analyzeTemplate([{ type: 'BODY', text: 'x' }, { type: 'LIMITED_TIME_OFFER' }], null)
        .unsupported,
    ).toMatch(/tempo limitado/);
  });

  it('aponta o que falta e monta os componentes de envio', () => {
    const a = analyzeTemplate(rich, 'POSITIONAL', 'MARKETING');
    expect(Object.keys(paramsErrors(a, {})).sort()).toEqual([
      'buttonUrl.1',
      'couponCode',
      'headerMediaLink',
    ]);
    const r = resolveParams(a, { '1': { source: 'name' } }, contact, {
      headerMediaLink: 'https://cdn.loja.com/natal.jpg',
      buttonUrl: { '1': { source: 'attribute', value: 'produto' } },
      couponCode: 'NATAL20',
    });
    if (!r.ok) throw new Error(r.reason);
    expect(
      templateComponents({
        to: '+5511999990000',
        name: 'cupom',
        language: 'pt_BR',
        bodyParameters: r.params,
        header: r.header,
        buttons: r.buttons,
      }),
    ).toEqual([
      {
        type: 'header',
        parameters: [{ type: 'image', image: { link: 'https://cdn.loja.com/natal.jpg' } }],
      },
      { type: 'body', parameters: [{ type: 'text', text: 'Ana' }] },
      {
        type: 'button',
        sub_type: 'url',
        index: '1',
        parameters: [{ type: 'text', text: 't%C3%AAnis%20azul' }],
      },
      {
        type: 'button',
        sub_type: 'copy_code',
        index: '0',
        parameters: [{ type: 'coupon_code', coupon_code: 'NATAL20' }],
      },
    ]);
    // sem valor para o contato: pula com motivo
    const empty = resolveParams(
      a,
      { '1': { source: 'name' } },
      { name: 'Ana', attributes: {} },
      {
        headerMediaLink: 'https://cdn.loja.com/natal.jpg',
        buttonUrl: { '1': { source: 'attribute', value: 'produto' } },
        couponCode: 'NATAL20',
      },
    );
    expect(empty).toMatchObject({ ok: false, reason: /link do botão/ });
  });
});
