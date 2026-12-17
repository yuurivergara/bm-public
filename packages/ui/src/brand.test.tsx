import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BrandMark, FAVICON_SVG, Wordmark } from './brand';

describe('marca', () => {
  it('logo decorativo fica escondido de leitores de tela', () => {
    const html = renderToStaticMarkup(<BrandMark />);
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('<title>');
  });
  it('logo sozinho tem nome acessível', () => {
    const html = renderToStaticMarkup(<BrandMark title="Vendra" />);
    expect(html).toContain('role="img"');
    expect(html).toContain('<title>Vendra</title>');
  });
  it('wordmark mostra o nome do produto', () => {
    expect(renderToStaticMarkup(<Wordmark />)).toContain('>Vendra<');
  });
  it('favicon usa o laranja da marca', () => {
    expect(FAVICON_SVG).toContain('#ff7a2f');
  });
});
