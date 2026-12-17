/** Nome e marca do produto (D-26): a etiqueta laranja com o V recortado, herdada do projeto Vendra. */
export const BRAND = {
  name: 'Vendra',
  tagline: 'Disparo pela API oficial do WhatsApp',
  color: '#ff7a2f',
} as const;

const TAG =
  'M4 7.5A3.5 3.5 0 0 1 7.5 4h10.1a3.5 3.5 0 0 1 2.47 1.03l7.9 7.9a3.5 3.5 0 0 1 0 4.95l-10.1 10.1a3.5 3.5 0 0 1-4.95 0l-7.9-7.9A3.5 3.5 0 0 1 4 17.6Z';
const V = 'm10 11 4.6 9.2a.6.6 0 0 0 1.07 0L20.2 11';

/** Logo. Decorativo por padrão; passe `title` quando estiver sozinho (sem o nome ao lado). */
export function BrandMark({ size = 28, title }: { size?: number; title?: string }) {
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: o <title> só existe quando o logo não é decorativo
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      <path d={TAG} fill="var(--accent, #ff7a2f)" />
      <path
        d={V}
        fill="none"
        stroke="var(--on-accent, #1b0a00)"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Logo + nome, para cabeçalhos. */
export function Wordmark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span
      className={className}
      style={{ display: 'inline-flex', alignItems: 'center', gap: size * 0.35 }}
    >
      <BrandMark size={size} />
      <span
        className="font-display"
        style={{ fontWeight: 750, fontSize: size * 0.72, lineHeight: 1, color: 'var(--fg)' }}
      >
        {BRAND.name}
      </span>
    </span>
  );
}

/** SVG do favicon (mesmo desenho, cores fixas). */
export const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><title>Vendra</title><path d="${TAG}" fill="#ff7a2f"/><path d="${V}" fill="none" stroke="#1b0a00" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
