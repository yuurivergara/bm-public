# CLAUDE.md — contexto do projeto para agentes

**Vendra**: SaaS self-service (desde 17/12/2026, D-17) para empresas dispararem campanhas de WhatsApp
**somente pela API oficial da Meta (Cloud API)**, com inbox, automações, recuperação de vendas e IA nas próximas
fases. Antes era plataforma interna do operador. Idioma de trabalho com o usuário: **português**. O usuário é
programador e único desenvolvedor; trate-o como parceiro técnico.

## Leia antes de qualquer trabalho

1. `docs/00-decisoes-discovery.md` — decisões D-01…D-28 e o que está **fora de escopo**.
   SaaS: spec `docs/superpowers/specs/2026-12-17-vendra-saas-design.md` (fases F0…F6).
2. `docs/05-roadmap.md` — plano semanal e seção **7. Progresso** (estado atual).
3. `docs/02-arquitetura.md` e `docs/03-modelo-de-dados.md` antes de mexer em módulos/banco.
4. `docs/09-pendencias-meta.md` — itens da Meta ainda **não validados** na documentação oficial.

## Regras inegociáveis

- **Somente APIs oficiais da Meta.** Nada de Evolution/Baileys/WhatsApp Web.
- **Fora de escopo, mesmo se pedido:** rodízio de números entre BMs, "aquecimento" artificial,
  variação de texto para evadir detecção, proxies rotativos, multi-login, BMs próprias para
  disparar por terceiros, usar contatos de um cliente em campanha de outro. Explique o risco
  (bloqueio do app inteiro, LGPD) e ofereça a alternativa legítima.
- **Nunca** armazenar login/senha de Facebook de clientes; nunca pedir credenciais pelo chat.
- **Não inventar endpoints/campos/erros da Meta.** Confirmar na documentação oficial vigente;
  itens não confirmados ficam marcados "⚠️ a validar".
- Ativos Meta pertencem aos clientes; um número ativo por cliente/WABA (D-13).

## Comandos

```bash
pnpm install && pnpm build
pnpm lint          # Biome — precisa sair com código 0
pnpm typecheck
pnpm test          # exige Postgres local (docker compose up -d); TEST_DATABASE_ADMIN_URL opcional
pnpm e2e           # Playwright (celular/tablet/computador) com prints em apps/e2e/prints; rode pnpm build antes
pnpm db:migrate    # DATABASE_ADMIN_URL + DATABASE_APP_PASSWORD
pnpm dev:api
```
Definição de pronto: lint, typecheck, testes e e2e verdes; CI (`.github/workflows/ci.yml`) verde. Toda tela
nova é responsiva (sem rolagem horizontal em 390/768/1440) e ganha teste e2e com print.

## Convenções de código

- Monorepo pnpm + Turborepo. Pacotes **CommonJS** (TS `module: NodeNext`). Node 22.
- `packages/db/migrations/*.sql` são a **fonte da verdade** do banco (migrador próprio em
  `packages/db/src/migrator.ts`). O schema Drizzle (`schema.ts`) espelha as migrations; o teste de
  drift falha se divergirem. Migrations já publicadas nunca são editadas — crie uma nova.
- **Toda tabela com `tenant_id` precisa de RLS habilitada + forçada + política** (teste automático
  em `packages/db/src/db.test.ts`; exceções documentadas em `RLS_EXEMPT`). Acesse dados de cliente
  com `withTenant(db, tenantId, fn)` / `setTenantContext(tx, id)`.
- A aplicação conecta como `bm_app` (sem BYPASSRLS); migrations rodam como dono do schema.
- Toda escrita administrativa grava `AuditService.record(ctx, entry, tx)` **na mesma transação**.
- Validação de entrada com zod nos controllers (`ZodPipe`); erros no formato
  `{ code, message, details, traceId }` (`AppError`).
- Permissões: matriz em `packages/shared/src/rbac.ts` + `@RequirePermission()`. Rotas são privadas
  por padrão; use `@Public()` só quando necessário. Usuário de cliente (`users.kind = 'customer'`) só acessa
  rotas com o `tenantId` de uma empresa dele (`@TenantParam` se o parâmetro tiver outro nome) ou marcadas
  `@CustomerAllowed()`; permissões em `PLATFORM_ONLY` nunca vão para cliente. O teste
  `tenant-access.e2e.test.ts` enumera todas as rotas: rota nova entra nele automaticamente.
- Dinheiro em milésimos de real (`*_millis`); carteira sempre com advisory lock por empresa.
- Front: `apps/site` (site pré-renderizado em `/`) e `apps/web` (painel em `/app`; equipe em `/app/admin`).
- Segredos (tokens Meta, TOTP) sempre com `encryptSecret`/`decryptSecret`; nunca em logs.
- Telefones: `normalizePhone` (E.164, nono dígito); logs usam `maskPhone`.
- Testes de API: `apps/api/src/test/harness.ts` cria banco isolado por suíte.

## Estado atual (ver roadmap §7)

- ✅ S1 Fundação: monorepo, CI, banco com RLS, auth senha+TOTP, sessões, RBAC, auditoria,
  CRUD de clientes, Dockerfile. Chave mestra MASTER_KEY (D-16). 61 testes.
- ✅ S2 Ativos + Meta: `packages/meta-client` (Graph API v27.0, catálogo de erros), `apps/meta-sim`,
  webhooks (verificação, assinatura, fila em `webhook_events`, processador + handlers de ativos),
  cadastro de ativos por parceria/manual e sync. Referência oficial validada em `docs/10-meta-referencia.md`
  (consulte-a antes de usar qualquer campo/endpoint). 127 testes. Falta validar com app/número reais da Meta.
- ✅ S3 Números + templates: estoque (provedor manual), registro na WABA (request/verify/register, PIN cifrado),
  liberação com quarentena, templates por cliente (criar/sync/excluir) e webhooks de template. Migration 0003.
  147 testes. Staging e2e cobre registro + aprovação via webhook (meta-sim). Falta validar com número/app reais.
- ✅ S4 Contatos: importação CSV/XLSX/TXT com prévia (fila `contact_import_jobs`, COPY numa temporária porque
  COPY não funciona com RLS), declaração de origem → `consent_records`, listas, supressão permanente por hash.
  Migrations 0004–0005 (0005: índices de FK; teste exige índice em toda FK). 157 testes. Carga no staging: 1M linhas em 194 s (`deploy/staging-import-load.sh`).
- ✅ S5 Envio + capacidade (`apps/api/src/campaigns/`): fila no Postgres (`campaign_dispatch` + `campaign_recipients`),
  limite de 24 h por portfolio (`capacity_usage` + advisory lock), erros pelo catálogo, status e opt-out por webhook,
  **app próprio do cliente** (App Secret por conexão: proof + webhooks). Migration 0006. Envio só com variáveis no corpo
  (docs/10 §12). 169 testes.
- ✅ Painel web (`apps/web`, Vite + React + TanStack Query + Tailwind), servido pela própria API (`WEB_DIST_DIR`,
  fallback SPA). Login com TOTP, clientes, conexão (token + app próprio do cliente), número, modelos, importação,
  opt-out, disparos (assistente + acompanhamento), estoque e usuários. 205 testes no total.
- ✅ Produção (23/11): pilha `bm-prod` em `/opt/bm-prod`, https://painel.179-197-76-7.sslip.io, Graph API real;
  promovida do staging com `deploy/prod-init.sh [sha7]` (o Actions só implanta o staging). Pendente do Yuri:
  `set-meta-app.sh --prod`, `set-backup-r2.sh --prod`, parar Vendra/bms/copy-whats.
- 🟡 S7 Embedded Signup (Tech Provider, app **Vendra** `1735730090868137`, App Review aprovado em 01/12): links de uso
  único (`onboarding_links`, migration 0007), página pública `/connect/:token`, troca do código + `debug_token` +
  cadastro + webhooks + registro do número (`apps/api/src/onboarding/`). Ref. docs/10 §13. 220 testes. Falta na Meta:
  publicar o app, domínio no FBL4B, criar a configuração (`META_ES_CONFIG_ID`) e o webhook do app.
- ✅ F0 Base SaaS (17/12, branch `feat/vendra-saas-f0`): contas self-service (cadastro, e-mail, TOTP), membros por
  empresa e isolamento do cliente, aprovação antes do 1º disparo, planos/assinatura/carteira/créditos de IA
  (lançados pelo admin até o gateway, D-19), projetos, site Vendra em `/`, painel em `/app` (área do cliente e
  área admin), limite por IP só na API. Migration 0009. 305 testes + 51 e2e. Roadmap §7 "F0".
  Acompanhamento com prints: artifact "Vendra: acompanhamento".
- ✅ F1 Disparo completo (17/12, branch `feat/vendra-f1`): vários números por operação e por cliente (limite `numbers`
  do plano, D-24), saúde/etiquetas, rampa de limite, agendamento/ondas/janela, A/B, carteira no disparo (reserva e
  acerto), relatórios + CSV, modelos com mídia/botão URL/cupom (docs/10 §12.1), conexão reserva com troca automática,
  compra de número pelo cliente (D-25). Migrations 0010–0013. 219 testes da API + 69 e2e. Roadmap §7 "F1".
- ✅ F2 Caixa de entrada (17/12, branch `feat/vendra-f2`): conversas pelo webhook (BSUID ou telefone, idempotente), janela de
  24 h (modelo fora dela, cobrado), mídia baixada ao chegar (`apps/api/src/inbox/`, volume `bm-inbox-media`), SSE com
  `pg_notify('inbox')`, atribuição, notas, respostas rápidas; papel atendente com `inbox.reply`. Migrations 0014–0015. Ref. docs/10 §15.
- ⏳ Próximo: F3 automações + CRM (spec §6.5). Provedor de números: parecer em `docs/11-provedores-de-numeros.md`.
- 🟡 Infra (D-16/D-16a/D-16b): staging no ar em https://bm.179-197-76-7.sslip.io (VPS BMS, `/opt/bm-platform`,
  projeto compose `bm-platform`, com meta-sim). Deploy oficial: Actions → GHCR → `ssh deploy@… "deploy <sha>"`
  (comando forçado `deploy/bm-deploy.sh`); ponte manual `deploy/vps-deploy.sh`; teste ponta a ponta
  `deploy/staging-e2e.sh`; app real da Meta: `deploy/set-meta-app.sh`. Merge no master dispara o deploy (ativo desde o PR #1).
  Backup: WAL-G (`deploy/postgres/`, serviço `bm-backup`) com restauração testada; destino ainda local.
  Decidido em 16/11 (`decisoes/2026-11-16-infra-producao.html`): produção na própria VPS BMS, com Vendra, bms e
  copy-whats **parados (sem remover)**; backup no **Cloudflare R2** (`deploy/set-backup-r2.sh`, pede as chaves
  sem eco); monitor **healthchecks.io** (ping do backup) + **UptimeRobot** (`/readyz`).

## Infra / VPS (D-16)

- MVP e piloto rodam em **VPS** (docker compose de produção), não na AWS. Staging: VPS BMS (`ssh bms-vps`),
  via Coolify. O PC do Yuri usa Cloudflare WARP, que a VPS bloqueia: `warp-cli --accept-tos disconnect`.
- Na VPS BMS a **Vendra** é produção de outro projeto: nunca parar/alterar containers que não sejam da
  plataforma sem confirmar a lista exata com o Yuri.
- Condições obrigatórias: backup contínuo **fora** da VPS + restauração testada; Cloudflare na
  frente, firewall, SSH só por chave, atualizações automáticas, Postgres/Redis sem porta pública;
  monitor externo com alerta.
- A plataforma oficial **não deve dividir servidor com a Evolution** (ou fica totalmente isolada).
- Ao operar a VPS: preferir scripts versionados no repositório; mostrar o comando e pedir
  confirmação antes de qualquer ação destrutiva ou que altere firewall/SSH; nunca exibir segredos.

## Pendências do usuário (fora do código)

- Verificação da empresa / app no Meta for Developers (há algo "em análise" — confirmar o quê).
- App Review (acesso avançado `whatsapp_business_management` / `whatsapp_business_messaging`).
- Política de privacidade e termos publicados; domínio + Cloudflare.
- Provedor de números virtuais (código de verificação por API).
- Decisão sobre o cliente urgente (docs/07-riscos.md, R-02).
