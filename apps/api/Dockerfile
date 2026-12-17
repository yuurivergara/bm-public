# Imagem única da API: entrypoints api (padrão), webhooks e workers serão comandos distintos.
# Inclui o site (apps/site, HTML pré-renderizado, em /) e o painel (apps/web, SPA, em /app), servidos pela
# própria API a partir de SITE_DIST_DIR e WEB_DIST_DIR.
FROM node:22-alpine AS build
WORKDIR /repo
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm --filter @bm/api... build \
 && pnpm --filter @bm/web build \
 && pnpm --filter @bm/site build \
 && pnpm --filter @bm/api deploy --legacy --prod /out

FROM node:22-alpine AS runtime
ENV NODE_ENV=production
ENV WEB_DIST_DIR=/app/web
ENV SITE_DIST_DIR=/app/site
WORKDIR /app
RUN addgroup -S app && adduser -S app -G app \
 && install -d -o app -g app -m 700 /data/imports /data/inbox-media
COPY --from=build --chown=app:app /out ./
COPY --from=build /repo/apps/web/dist /app/web
COPY --from=build /repo/apps/site/dist /app/site
# Arquivos de compose da mesma versão: o deploy na VPS (deploy/bm-deploy.sh) os extrai da imagem.
COPY deploy/docker-compose.prod.yml deploy/docker-compose.vps.yml deploy/docker-compose.sim.yml /app/deploy/
COPY deploy/postgres/ /app/deploy/postgres/
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "dist/main.js"]
