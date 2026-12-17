import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * Site público (landing page). O build gera o bundle do cliente e um bundle SSR; o
 * scripts/prerender.mjs renderiza cada página em HTML estático (dist/<rota>/index.html),
 * servido pela API na raiz (SITE_DIST_DIR). Em dev, /api vai para a API local.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5174,
    proxy: {
      '/api': { target: process.env.API_URL ?? 'http://localhost:3000' },
      '/app': { target: process.env.API_URL ?? 'http://localhost:3000' },
    },
  },
  build: { outDir: 'dist', sourcemap: false },
  test: { environment: 'node', include: ['src/**/*.test.ts', 'src/**/*.test.tsx'] },
});
