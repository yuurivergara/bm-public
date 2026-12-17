import { renderToString } from 'react-dom/server';
import { App, ROUTES, type RoutePath } from './App';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML da página e as tags do <head> (título, descrição, Open Graph). */
export function render(path: RoutePath, origin: string) {
  const r = ROUTES[path];
  const url = `${origin}${path === '/' ? '/' : path}`;
  const head = [
    `<title>${esc(r.title)}</title>`,
    `<meta name="description" content="${esc(r.description)}" />`,
    `<link rel="canonical" href="${esc(url)}" />`,
    '<meta property="og:type" content="website" />',
    '<meta property="og:locale" content="pt_BR" />',
    '<meta property="og:site_name" content="Vendra" />',
    `<meta property="og:title" content="${esc(r.title)}" />`,
    `<meta property="og:description" content="${esc(r.description)}" />`,
    `<meta property="og:url" content="${esc(url)}" />`,
    '<meta name="twitter:card" content="summary" />',
  ].join('\n    ');
  return { html: renderToString(<App path={path} />), head };
}

export const paths = Object.keys(ROUTES) as RoutePath[];
