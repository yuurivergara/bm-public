# 05 — Roadmap

> Status: **aguardando aprovação** · Equipe: 1 dev + Claude (D-10) · Prioridade: prazo (D-11)
> Estimativas assumem dedicação integral; serão recalibradas ao fim de cada semana.

## 1. Duas trilhas em paralelo

```mermaid
gantt
  dateFormat  YYYY-MM-DD
  axisFormat  S%W
  title Trilhas MVP 1 e MVP 2 (semanas relativas)
  section Trilha Meta (operador)
  Verificação da empresa do operador     :m1, 2026-11-23, 14d
  App Meta + número de teste             :m2, 2026-11-23, 3d
  App Review (acesso avançado)           :m3, after m2, 21d
  Tech Provider + Embedded Signup config :m4, after m3, 7d
  section MVP 1
  S1 Fundação                            :s1, 2026-11-23, 7d
  S2 Ativos + Meta client + webhooks     :s2, after s1, 7d
  S3 Números + templates manuais         :s3, after s2, 7d
  S4 Importação de contatos              :s4, after s3, 7d
  S5 Messaging + Capacity                :s5, after s4, 7d
  S6 Painel + alertas + piloto           :s6, after s5, 7d
  section MVP 2
  S7-S8 Embedded Signup + migração       :s7, after s6, 14d
  S9 Template Manager                    :s9, after s7, 7d
  S10 Ondas avançadas + custos           :s10, after s9, 7d
  S11 Observabilidade + carga + DR       :s11, after s10, 7d
  S12 Hardening + migração em escala     :s12, after s11, 7d
```
(Datas ilustrativas a partir da aprovação.)

### Trilha Meta — responsabilidade do operador, com meu guia passo a passo
| Passo | Critério de conclusão |
|---|---|
| T1. Verificar a empresa (CNPJ) no Business Manager | Status "verificada" |
| T2. Criar app (tipo Business) no Meta for Developers + produto WhatsApp | App ID, número de teste ativo |
| T3. Política de privacidade e termos publicados (exigidos no fluxo) | URLs públicas |
| T4. App Review: acesso avançado a `whatsapp_business_management`, `whatsapp_business_messaging` (+ `public_profile`) — ⚠️ lista a validar | Permissões aprovadas |
| T5. Concluir requisitos de Tech Provider e configurar Embedded Signup | `config_id` gerado, app em modo Live |

**Caminho crítico:** sem T4, a plataforma não envia pelas BMs dos clientes. T1–T3 começam **no dia 1**.

## 2. Mapeamento das 14 fases do prompt

| Fase | Onde entra |
|---|---|
| 1 Discovery | ✅ concluída |
| 2 Arquitetura e documentação | ✅ este pacote (após aprovação) |
| 3 Banco e infraestrutura | S1 (base) · S11 (completa) |
| 4 Autenticação e multi-tenancy | S1 |
| 5 Integração Meta | S2 (client + webhooks) · S7 (Embedded Signup) |
| 6 Provisioning Engine | S2–S3 (parceria/manual + números) · S7–S8 (Embedded Signup) |
| 7 Account Manager | S2 (sync) · S6 (painel) |
| 8 Messaging Engine | S4–S5 · S10 (ondas avançadas) |
| 9 Capacity Manager | S5 |
| 10 Dashboard administrativo | S6 (básico) · S10–S11 (completo) |
| 11 Dashboard dos clientes | ❌ removida (D-04); substituída por relatórios exportáveis (S10) |
| 12 Observabilidade e segurança | S1 (base) · S11 (completa) |
| 13 Testes de carga | S11 |
| 14 Deploy em produção | S6 (piloto) · S12 (escala) |

## 3. MVP 1 — semanas 1 a 6

**Objetivo:** atender o cliente urgente e um piloto de 5–10 clientes com disparo oficial, seguro e dentro do limite.

| Semana | Entregáveis | Critérios de conclusão |
|---|---|---|
| **S1 Fundação** | Monorepo (pnpm/Turborepo), CI (lint, testes, build, scan), docker-compose (Postgres, Redis, MinIO), schema v1 + migrations, RLS, auth com TOTP, RBAC, auditoria, Terraform base de staging | CI verde; login com TOTP; teste automatizado prova isolamento RLS; staging sobe via Terraform |
| **S2 Ativos + Meta** | `meta-client` tipado + catálogo de erros + **meta-sim**; cadastro de cliente; cadastro de ativos por parceria/manual; criptografia de tokens (KMS); webhooks (verificação, assinatura, ingestão, processor); sync de limites/qualidade | Webhook assinado processado ponta a ponta no staging com número de teste Meta; token nunca aparece em log (teste) |
| **S3 Números + templates** | Number Inventory (provedor manual), registro de número na WABA (request/verify/register), templates por cliente (criação manual, submissão, sync de status) | Número de teste registrado; template aprovado sincronizado via webhook |
| **S4 Contatos** | Upload CSV/XLSX/TXT, normalização E.164 (nono dígito), dedupe, supressão, declaração de origem, relatório de pré-visualização, listas | Arquivo de 1M linhas importado em < 10 min no staging; contato suprimido nunca entra na lista |
| **S5 Messaging + Capacity** | Campanhas, pré-validações, congelamento de audiência, dispatcher, reserva atômica de capacidade (Lua), sender com rate limit por número, retries/backoff, DLQ, status por webhook, opt-out automático, ondas simples, pausa automática | Testes provam: nunca excede `limite × margem`; idempotência (zero duplicadas em 10k envios com falhas injetadas); opt-out < 60 s |
| **S6 Painel + piloto** | Painel: clientes, ativos, campanhas, capacidade, alertas, filas; alertas Telegram/e-mail; observabilidade básica (logs, Sentry, métricas principais); deploy prod; runbook de incidentes | Piloto envia campanha real dentro do limite; alerta de qualidade testado; backup restaurado com sucesso uma vez |

**Fora do MVP 1:** Embedded Signup (clientes do piloto conectam por parceria), biblioteca de templates, custos detalhados, teste de carga completo.

**Ponte para o cliente urgente:** ver `07-riscos.md` R-02 — depende do App Review; alternativas documentadas.

## 4. MVP 2 — semanas 7 a 12

**Objetivo:** onboarding automatizado (100/dia) e migração gradual dos ~200 clientes.

| Semana | Entregáveis | Critérios de conclusão |
|---|---|---|
| **S7–S8 Embedded Signup** | Página `/connect/:token`, links de uso único, troca de código, registro automático de ativos, assinatura de webhooks, atribuição automática de número, captura automática do código via provedor, checklist (verificação, pagamento, nome exibido), painel de migração | Onboarding completo sem intervenção manual em staging; 20 onboardings simulados em paralelo sem erro |
| **S9 Template Manager** | Biblioteca, variáveis, aplicação em lote, acompanhamento de categoria/qualidade, taxa de aprovação por modelo | Modelo aplicado a 50 clientes simulados em 1 ação; reclassificação gera alerta |
| **S10 Ondas + custos** | Portões de qualidade configuráveis, tabela de preços, custo estimado/real, teto por cliente, previsão de fatura, relatórios PDF/XLSX | Campanha bloqueada ao atingir teto; relatório gerado |
| **S11 Observabilidade, carga, DR** | Dashboards Grafana, alertas completos, tracing, **testes de carga** (ver plano), teste de DR (restauração completa), arquivamento de partições | Patamar Lançamento comprovado (1M destinatários/dia em simulação); RTO ≤ 4 h medido |
| **S12 Hardening + escala** | Revisão de segurança (OWASP, ZAP), ajustes de autoscaling, documentação de operação, migração em lotes de 20 clientes/dia | Checklist de produção 100%; 50+ clientes migrados sem incidente crítico |

## 5. Pós-MVP (backlog priorizado)

1. **Modo BSP** (linha de crédito por API) — quando credenciado.
2. Opção B de respostas (auto-resposta com redirecionamento) — flag por cliente.
3. Avaliação da Marketing Messages API da Meta para templates de marketing (⚠️ a investigar).
4. Réplica de leitura para dashboards; consultas ao arquivo histórico pelo painel.
5. Automação de compra/cancelamento de números via API do provedor.
6. Patamar Crescimento: autoscaling avançado, separação de workers por tipo.

## 6. Definição de pronto (vale para toda entrega)

- Código com testes (unitários + integração) e CI verde.
- Migrations revisadas; rollback ou plano de contorno documentado.
- Métricas e logs para o novo fluxo; alerta quando aplicável.
- Ações administrativas auditadas.
- Documentação (`docs/`) e README atualizados.
- Nenhum segredo, token ou telefone completo em logs.

## 7. Progresso

### S1 — Fundação ✅

| Item | Status | Observações |
|---|---|---|
| Monorepo pnpm + Turborepo + Biome | ✅ | |
| CI (lint, build, typecheck, testes com Postgres, build da imagem) | ✅ | `.github/workflows/ci.yml` |
| docker-compose (Postgres, Redis, MinIO) | ✅ | |
| Migrador SQL + migration 0001 (operadores, sessões, clientes, configurações, auditoria particionada) | ✅ | Papel `bm_app` sem BYPASSRLS |
| RLS com teste automático (toda tabela com `tenant_id` precisa de política) | ✅ | `packages/db/src/db.test.ts` |
| Login senha (argon2id) + TOTP obrigatório, anti-replay, bloqueio após 5 falhas, rate limit | ✅ | |
| Sessões (cookie HttpOnly/SameSite=Strict, expiração por inatividade e absoluta, revogação) | ✅ | |
| RBAC (owner/operator/viewer) | ✅ | Matriz em `packages/shared/src/rbac.ts` |
| Auditoria append-only na mesma transação, sem segredos | ✅ | |
| CRUD de clientes + configurações (RLS) + transições de status | ✅ | CNPJ alfanumérico suportado (vigente desde jul/2026) |
| Envelope encryption (chave local em dev) | ✅ | Sem KMS no MVP: `MASTER_KEY` (D-16) |
| Dockerfile da API | ✅ | Validado via `pnpm deploy`; build Docker roda no CI |
| Infra de staging (VPS BMS) | ✅ | VPS endurecida (`deploy/provision.sh`). Staging em https://bm.179-197-76-7.sslip.io. Deploy oficial (D-16b): GitHub Actions → GHCR → SSH com comando forçado (`deploy/bm-deploy.sh`) (ativo desde o merge do PR #1); ponte manual `deploy/vps-deploy.sh` |
| Chave mestra sem KMS (D-16) | ✅ | `MASTER_KEY`/`MASTER_KEY_ID` em staging/prod; `LOCAL_MASTER_KEY` continua só dev/test |
| Backup contínuo do Postgres fora da VPS + restauração testada | 🟡 | WAL-G: WAL cifrado a cada ≤ 5 min, base diária, restauração testada toda semana no staging e a cada push no CI (`deploy/postgres/test-backup.sh`). Falta o destino **fora** da VPS (R2/B2; hoje volume local) e o `BACKUP_PING_URL` |
| Painel web — tela de login | ✅ | No painel `apps/web` (Vite + React; ver "Painel web" abaixo) |

### S2 — Ativos + Meta ✅ (com simulador; falta validar com app/número reais da Meta)

| Item | Status | Observações |
|---|---|---|
| Referência oficial da Meta validada | ✅ | `docs/10-meta-referencia.md` (Graph API v27.0); `docs/09` atualizado |
| `packages/meta-client` | ✅ | Bearer + `appsecret_proof`, timeout, POST com timeout = ambíguo, paginação, `debug_token`, `subscribed_apps` |
| Catálogo de erros | ✅ | `classifyMetaError` (code + `is_transient`, ações de §6.3 do 02) |
| `apps/meta-sim` | ✅ | Graph API simulada (token, proof, alcance, fields, erros injetáveis) + webhooks assinados; roda no staging (rede interna) |
| Migration 0002 (ativos, saúde, rotas, `webhook_events` particionada) | ✅ | Aplicada no staging |
| Webhooks: verificação, assinatura no corpo bruto, ingestão sem rate limit | ✅ | Um evento por `change`; resposta imediata |
| Processador de webhooks | ✅ | Fila em Postgres (lease + `SKIP LOCKED`), dedupe 7 dias, backoff até 60 min, `dead` após 8 tentativas |
| Handlers de ativos | ✅ | `account_update`, `account_review_update`, `business_capability_update`, `phone_number_quality_update`, `phone_number_name_update`, `account_alerts` |
| Cadastro de ativos por parceria/manual | ✅ | `POST /tenants/:id/assets/partner-share`: valida na Meta, inscreve webhooks, cifra token, idempotente, 409 entre clientes |
| Sync de limites/qualidade | ✅ | `POST /tenants/:id/assets/sync` (manual); token revogado → conexão `broken`. Agendamento a cada 15 min entra com o worker de envio |
| Critério de aceite no staging | 🟡 | `deploy/staging-e2e.sh` passa com o **meta-sim**. Falta repetir com app + número de teste reais da Meta (depende do App Dashboard) |

### S3 — Números + templates ✅ (com simulador; falta validar com número/app reais da Meta)

| Item | Status | Observações |
|---|---|---|
| Referência oficial (registro de número e templates) | ✅ | `docs/10-meta-referencia.md` §10–§11 |
| Migration 0003 | ✅ | `number_providers`, `number_inventory`, `number_assignments` (D-13 por índices parciais), etapas de registro em `phone_numbers`, `message_templates`; RLS. Aplicada no staging |
| Estoque de números (provedor manual) | ✅ | E.164 exato (sem "corrigir" nono dígito), auditoria com telefone mascarado |
| Registro na WABA | ✅ | atribuir → `POST /{waba}/phone_numbers` → `request_code` (SMS/VOICE) → `verify_code` → `register` com PIN gerado e cifrado. `136024` (já verificado) pula para o registro. Re-registro após aprovação de nome (sinal `NAME_APPROVED_REREGISTER_NEEDED`) |
| Liberação + quarentena | ✅ | `deregister` + quarentena de `NUMBER_QUARANTINE_DAYS` (90). A Meta não apaga número: reuso exige remover no WhatsApp Manager |
| Templates por cliente | ✅ | Criar (validação local das regras oficiais + botão de descadastro em marketing), sync (status, categoria, qualidade, apagados fora), excluir um idioma (`hsm_id`) |
| Webhooks de template | ✅ | `message_template_status_update`, `message_template_quality_update`, `template_category_update` (aviso × efetivação) |
| meta-sim | ✅ | Endpoints de registro (código consultável em `/_sim/verification-codes/:id`, limite 10/72 h) e de templates; `/_sim/templates/:id/review` emite o webhook de revisão |
| Critério de aceite no staging | 🟡 | `deploy/staging-e2e.sh` (passos 7–8) registra um número e aprova um template via webhook pela URL pública, com o **meta-sim**. Falta repetir com número e app reais |
| Biblioteca de templates (aplicar em lote) | ⏳ | S9 Template Manager |
| Provedor de números com API (código por webhook) | ⏳ | Depende da escolha do provedor (pendência do usuário) |

**Testes atuais:** 147 (27 shared, 10 banco/RLS, 26 meta-client, 10 meta-sim, 74 API).

### S4 — Contatos ✅

| Item | Status | Observações |
|---|---|---|
| Migration 0004 | ✅ | `contact_imports`, `contact_import_rows` (UNLOGGED), `contact_import_jobs` (fila sem RLS, só IDs), `contacts`, `contact_lists`, `contact_list_members`, `consent_records`, `suppressions`; RLS. Aplicada no staging |
| Upload CSV/XLSX/TXT | ✅ | Multipart em streaming direto para disco (limite `IMPORT_MAX_BYTES`, 200 MB); separador e encoding (UTF-8/latin1) detectados; XLSX em streaming (1ª planilha); arquivo apagado após a análise, fica o SHA-256 |
| Declaração de origem | ✅ | Obrigatória: origem, base legal (LGPD), aceite e observação; vira `consent_records` na confirmação |
| Normalização + dedupe + prévia | ✅ | E.164 com nono dígito; classifica válido / inválido / duplicado / suprimido / já existente; amostra de até 20 erros |
| Listas | ✅ | Confirmação em lote: upsert de contatos (atributos mesclados), lista, membros, consentimento |
| Supressão | ✅ | Permanente, por hash do telefone por cliente; aplicada na análise, na confirmação (inclusive supressões feitas depois da prévia) e na inserção de membros; supressão manual tira o contato das listas existentes |
| Critério de aceite no staging | ✅ | `deploy/staging-import-load.sh`: **1M linhas em 194–231 s** (upload 2 s · prévia 45–57 s · confirmação 147–172 s; o maior com os índices da 0005), 980 mil válidas, 10 mil inválidas, 10 mil duplicadas — limite era 600 s |
| Índices das FKs (migration 0005) | ✅ | Apagar os contatos da carga travou horas: `consent_records` não tinha índice por `contact_id`. Corrigido + teste que exige índice em toda FK (exceções documentadas) |
| Tela de importação (front) | ✅ | No painel `apps/web` (assistente: arquivo → origem → colunas → conferir → pronto) |

**Testes atuais:** 157 (28 shared, 11 banco/RLS/FKs, 26 meta-client, 10 meta-sim, 82 API).

### S5 — Envio + capacidade ✅ (com simulador; falta validar com app/número reais)

| Item | Status | Observações |
|---|---|---|
| Migration 0006 | ✅ | `campaigns`, `campaign_dispatch` (fila sem RLS, só IDs), `campaign_recipients`, `capacity_usage`; App Secret por conexão; motivo de supressão `marketing_opt_out` |
| Envio de template | ✅ | Formato validado na doc (docs/10 §12): variáveis do corpo (posicionais e nomeadas). Cabeçalho com mídia/variável e botão com parâmetro: recusados com motivo até validar |
| Capacidade | ✅ | Limite do portfolio × `CAPACITY_MARGIN` (90%) em 24 h móveis, lock por portfolio; quem já recebeu na janela não consome vaga; limite de pares de 6 s; ilimitado respeitado |
| Idempotência | ✅ | `sending` antes da chamada; timeout = `uncertain` (nunca reenviado sozinho); processo que cai deixa `sending` → `uncertain` |
| Erros | ✅ | Catálogo: transitórios com backoff (máx. 5), pares reagendados, spam/template/pacing pausam a campanha, pagamento/conta/token pausam o cliente (token → conexão `broken`), 131050 suprime, 131026 marca contato inválido |
| Status por webhook | ✅ | sent → delivered → read sem regredir; `failed` com código; duplicados descartados |
| Opt-out | ✅ | Botão de descadastro, palavra-chave exata (SAIR, PARAR, NÃO QUERO…) e `user_preferences = stop` → supressão permanente, sai das listas e cancela pendentes |
| Portão de qualidade | ✅ | > 10% de falhas (amostra ≥ 50) pausa a campanha |
| App próprio do cliente | ✅ | Ponte até o Tech Provider: `appId` + `appSecret` na conexão; proof e webhooks com o secret dele, só para as WABAs daquela conexão |
| Ondas, agendamento, relatório, reenvio de `uncertain` | ⏳ | Próximas etapas |
| Painel web | ✅ | Ver seção abaixo |

**Testes atuais:** 205 (28 shared, 11 banco/RLS/FKs, 26 meta-client, 10 meta-sim, 99 API, 31 painel).

### Painel web (MVP) ✅ 

| Item | Status | Observações |
|---|---|---|
| App `apps/web` | ✅ | SPA Vite + React 18 + React Router + TanStack Query + Tailwind 4, servido pela API (`WEB_DIST_DIR`, nota em docs/02 §1.4). Claro/escuro automático, funciona no celular |
| Telas | ✅ | Login (senha → QR/TOTP), Clientes (lista/busca/cadastro), cliente com abas (visão geral com próximos passos, conexão WhatsApp por token, número do estoque com registro passo a passo, modelos com prévia e validação, contatos + assistente de importação, opt-out, disparos), Disparos (todos os clientes), Novo disparo (assistente de 6 passos), acompanhamento do disparo (atualiza a cada 3 s), Números e Usuários (dono) |
| Disparos | ✅ | Ligados às rotas do S5 (`/campaigns`, `/capacity`, `/recipients`) |
| Testes | ✅ | 31 unitários no painel (erros da API, máscara de telefone, validação de modelo, mapeamento de colunas, progresso) + 4 e2e da API servindo o SPA |

### S7 — Embedded Signup (Tech Provider) 🟡 (código pronto e testado com simulador; falta a configuração na Meta)

App Review do app **Vendra** aprovado em 01/12/2026 (acesso avançado às duas permissões do WhatsApp). Referência
oficial em docs/10 §13.

| Item | Status | Observações |
|---|---|---|
| Migration 0007 | ✅ | `onboarding_links` (hash sha256 do token, status, validade). Sem RLS de propósito (a página pública acha o cliente pelo token); exceção em `RLS_EXEMPT` |
| Links de uso único | ✅ | `POST/GET /tenants/:id/onboarding-links`, revogar; validade `ONBOARDING_LINK_TTL_HOURS` (7 dias) |
| Página `/connect/:token` | ✅ | SPA público (fora da sessão): FB JS SDK, `FB.login` com `config_id`, evento de sessão (FINISH/CANCEL/ERROR, formatos v4 e v5) |
| Conclusão | ✅ | Troca do código → token de negócio, `debug_token` (escopos + WABA alcançada), `assets.connect` (conexão `business_integration`), `subscribed_apps`, `register` com PIN cifrado; link só consumido se der certo; tudo auditado (`onboarding.*`) |
| Painel | ✅ | Aba Conexão: "Conectar pelo Facebook (recomendado)" com gerar/copiar/cancelar link e acompanhamento; token manual vira alternativa |
| meta-sim | ✅ | `GET /oauth/access_token`, `POST /_sim/embedded-signup`, token de app no `debug_token`, `granular_scopes` por tipo de ativo |
| Config na Meta | ⏳ | Publicar o app, domínio do painel no FBL4B, criar a configuração (→ `META_ES_CONFIG_ID`), webhook do app |
| Números pré-verificados, coexistência (v5), painel de migração, onboarding em fila | ⏳ | Próximas etapas |

**Testes atuais:** 220 (28 shared, 11 banco/RLS/FKs, 28 meta-client, 12 meta-sim, 110 API, 31 painel).

### F0 — Base SaaS (Vendra) ✅ (17/12/2026)

Spec `docs/superpowers/specs/2026-12-17-vendra-saas-design.md`, plano `docs/superpowers/plans/2026-12-17-f0-base-saas.md`,
decisões D-17…D-28 (docs/00). Acompanhamento com prints: página "Vendra: acompanhamento".

| Item | Status | Observações |
|---|---|---|
| Migration 0009 | ✅ | `tenant_members`, `projects` (+ `project_id` em números, listas, modelos e disparos), `plans`, `subscriptions`, `wallet_ledger`, `ai_credit_ledger`, `email_tokens`, `recovery_codes`, `email_outbox`; perfil e análise em `tenants`; `app.memberships_of()` |
| Contas | ✅ | Cadastro aberto, confirmação de e-mail por código, autenticador obrigatório, esqueci a senha; e-mails pela fila `email_outbox` |
| Isolamento do cliente | ✅ | Guard: cliente só acessa rotas com o próprio `tenantId` ou marcadas `@CustomerAllowed()`; teste enumera todas as rotas |
| Aprovação (D-20) | ✅ | Perfil da empresa (CNPJ válido e único), fila da equipe, aprovar/pedir ajuste com e-mail; disparo bloqueado até aprovar |
| Planos e carteira (D-18/D-19) | ✅ | Planos públicos no site, assinatura, recarga/ajuste com nota e advisory lock, créditos de IA, limites do plano (409 `plan_limit`) |
| Projetos (D-23) | ✅ | CRUD e organização de listas, modelos e disparos; filtro `?projectId=` |
| Site (D-22) | ✅ | `apps/site` pré-renderizado em `/` (hero animado da rampa de limites, comparação oficial × não oficial, planos, FAQ, termos e privacidade — rascunho para revisão jurídica) |
| Painel | ✅ | Em `/app`: telas de acesso, casca responsiva (menu lateral recolhível, gaveta e barra inferior no celular), área do cliente (início com checklist, empresa, WhatsApp, número, modelos, contatos, opt-out, disparos, projetos, cobrança) e área admin (`/app/admin`: clientes, disparos, números, aprovações, planos, usuários, cobrança por empresa) |
| Limite por IP | ✅ | Só em `/api` (`API_RATE_LIMIT_PER_MIN`, padrão 300) |
| Testes de interface | ✅ | `apps/e2e` (Playwright) em celular 390, tablet 768 e computador 1440, sem rolagem horizontal, com prints; job `e2e` no CI |
| Pendências do Yuri | ⏳ | Confirmar a caixa `contato@vendra.comano.com.br`; revisão jurídica e dados da empresa nos termos/privacidade |

**Testes atuais:** 305 unitários/integração (181 API, 33 painel, 31 shared, 28 meta-client, 13 meta-sim, 13 banco, 4 ui,
2 site) + 51 de interface (17 cenários × 3 tamanhos de tela).

### F1 — Disparo completo ✅ (17/12/2026)

Plano `docs/superpowers/plans/2026-12-17-f1-disparo-completo.md`. Migrations 0010–0013. Acompanhamento com prints:
página "Vendra: acompanhamento" (itens f1-01…f1-11).

| Item | Status | Observações |
|---|---|---|
| Vários números (D-24) | ✅ | Operação com vários números e teto por número; se um cai, só ele pausa. Limite `numbers` do plano no lugar de D-13 |
| Saúde dos números | ✅ | Status, qualidade, envios 24 h, fila, alertas e etiquetas; mensagem de teste (10/h, cobrada) |
| Rampa de limite | ✅ | Tier atual, uso 24 h, próximo nível e passos oficiais (verificação ou 2 mil únicos em 30 dias; depois metade do limite em 7 dias) |
| Agendamento e ondas | ✅ | Agendar, N a cada M minutos, teto por dia, janela de horário |
| A/B | ✅ | Modelo B com divisão 10–90%; relatório compara e recomenda |
| Carteira no disparo | ✅ | Estimativa, reserva ao iniciar, acerto ao finalizar; bloqueio sem saldo |
| Ações | ✅ | Pausar, retomar, finalizar, reenviar `uncertain` (com aviso de duplicidade), cancelar |
| Relatórios | ✅ | Funil, falhas, por número, por dia, A/B, recomendações e CSV (lotes de 5 mil, proteção contra fórmula) |
| Modelos ricos | ✅ | Mídia no cabeçalho por link, botão URL com variável, copiar cupom (docs/10 §12.1). ⚠️ a validar: carrossel, oferta por tempo limitado, variável no cabeçalho de texto, criação de modelo com mídia pelo painel |
| Conexão reserva | ✅ | Outro token do cliente para a mesma WABA; troca automática sem pausar (`waba.failover`) |
| Compra de número (D-25) | ✅ | Cliente compra do estoque pelo painel; 1ª mensalidade da carteira; um número em ativação por vez. Compra no provedor segue com a equipe. Mensalidade recorrente → F6 |

**Testes atuais:** 219 da API, 39 do painel, 31 shared, 28 meta-client, 13 meta-sim, 13 banco, 4 ui, 2 site + 69 de
interface (23 cenários × 3 tamanhos de tela). Instabilidade conhecida: raramente a suíte `api.e2e.test.ts` é pulada numa
rodada da API inteira (passa isolada e em rodadas seguidas; causa ainda não reproduzida).

**Próximo:** F2 — caixa de entrada (conversas, janela de 24 h, mídia, tempo real; atribuição, notas e respostas rápidas).

### F2 — Caixa de entrada ✅ (17/12/2026)

Plano `docs/superpowers/plans/2026-12-17-f2-caixa-de-entrada.md`. Migrations 0014–0015. Referência Meta validada: docs/10 §15.

| Item | Status | Observações |
|---|---|---|
| Conversas a partir do webhook | ✅ | Texto, mídia, localização, contatos, botões, reação, não suportada; BSUID sem telefone; idempotente pelo wamid; resposta a disparo ligada à campanha; opt-out vira nota na conversa |
| Janela de 24 h | ✅ | Texto/mídia só com a janela aberta; fora dela, modelo aprovado (cobrado ao preço do plano, estorno se a Meta recusar); 131047 fecha a janela no painel |
| Mídia | ✅ | Download ao chegar (ID vale 7 dias), sha256, backoff; envio por upload (tipos e tamanhos da Meta). ⚠️ volume sem cópia fora da VPS |
| Tempo real | ✅ | `pg_notify` + SSE; selo de não lidas, título "(n) Vendra" e aviso do navegador |
| Atendimento | ✅ | Atribuir (atendente só para si), encerrar/reabrir, notas internas, respostas rápidas com "/" |
| Tela | ✅ | Lista + conversa no computador, uma coluna no celular/tablet; aba Conversas na área admin |

Decisões tomadas sem o Yuri (autonomia de 17/12): resposta livre grátis na plataforma; modelo pela caixa só sem mídia/botão
com variável; reação não abre a janela (⚠️ a validar); contato só com BSUID não recebe modelo (`recipient` em template não
validado).

**Testes atuais:** 252 da API, 46 do painel, 34 shared, 37 meta-client, 16 meta-sim, 13 banco + e2e (inclui 6 da caixa).

**Próximo:** F3 — automações e CRM (spec §6.5).
