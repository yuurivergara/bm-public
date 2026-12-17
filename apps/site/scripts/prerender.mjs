// Renderiza cada página do site em HTML estático: dist/index.html, dist/termos/index.html…
// O bundle SSR (dist-ssr) é temporário e removido no fim.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const ssr = join(root, 'dist-ssr');
const origin = (process.env.SITE_ORIGIN ?? 'https://vendra.comano.com.br').replace(/\/+$/, '');

const template = readFileSync(join(dist, 'index.html'), 'utf8');
const { render, paths } = await import(pathToFileURL(join(ssr, 'entry-server.js')).href);

for (const path of paths) {
  const { html, head } = render(path, origin);
  const page = template.replace('<!--head-->', head).replace('<!--app-->', html);
  const out = path === '/' ? join(dist, 'index.html') : join(dist, path.slice(1), 'index.html');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, page);
  console.log(`prerender ${path} → ${out.slice(root.length + 1)}`);
}
rmSync(ssr, { recursive: true, force: true });
