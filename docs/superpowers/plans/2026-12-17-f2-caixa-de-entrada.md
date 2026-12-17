# F2 Caixa de entrada — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O cliente atende pelo painel as conversas do WhatsApp de cada número: recebe texto e mídia, responde dentro da janela
de 24 h (ou com modelo fora dela), atribui a atendentes, faz notas, usa respostas rápidas e vê tudo em tempo real.

**Architecture:** O webhook `messages` (já processado em `MessagesHandler`) passa a gravar `conversations` + `inbox_messages`
e dispara `pg_notify('inbox', …)` dentro da transação. A mídia recebida vai para uma fila (`media_download_queue`, sem RLS,
como `campaign_dispatch`) que um worker baixa da Meta e guarda num diretório (`INBOX_MEDIA_DIR`, volume Docker). A API
expõe REST por tenant + um SSE (`/inbox/stream`) alimentado por um único `LISTEN inbox`. O painel ganha a tela Conversas
(lista + conversa, responsiva) que invalida as consultas a cada evento.

**Tech Stack:** NestJS + Fastify, postgres.js (`sql.listen`), Drizzle, @fastify/multipart, React + TanStack Query,
`EventSource`, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-17-vendra-saas-design.md` §6.4 (Inbox). Referência da Meta:
`docs/10-meta-referencia.md` §0 item 2 (BSUID), §3.2 e a nova §15 (Task 1).

## Global Constraints

- Somente Cloud API oficial; nenhum campo/endpoint fora da docs/10. O que não estiver lá fica "⚠️ a validar" e não é enviado.
- Janela de atendimento: "24-hour timer … resets" a cada mensagem do usuário. Fora dela só modelo aprovado (erro Meta `131047`).
- Texto livre: `text.body` até 4096 caracteres; legenda de mídia até 1024; `document.filename` permitido; áudio e figurinha
  sem legenda.
- Mídia de webhook: o ID **expira em 7 dias**; a URL de download vale 5 minutos e exige `Authorization: Bearer`.
- Contato identificado por BSUID (`from_user_id`/`contacts[].user_id`) com telefone opcional (`from`/`wa_id` podem faltar);
  responder usa `to` quando há telefone, senão `recipient` (BSUID).
- Toda tabela com `tenant_id` tem RLS forçada + política (exceto a fila de mídia, em `RLS_EXEMPT`); índice em toda FK.
- Escritas administrativas com `AuditService.record` na mesma transação (atribuir, fechar/reabrir, respostas rápidas).
  Mensagens e notas não vão para a auditoria (são o próprio registro).
- Dinheiro em milésimos; carteira com advisory lock. **Decisão (minha, a confirmar com o Yuri):** resposta livre não é
  cobrada no F2; modelo enviado pela caixa é cobrado ao preço por mensagem do plano, como a mensagem de teste.
- Não cria contato automaticamente para quem escreve (consentimento/LGPD): a conversa guarda nome e telefone. Pedido de
  saída continua suprimindo, e a conversa mostra o aviso. Modelo de marketing para suprimido → 409.
- Toda tela nova responsiva (390/768/1440 sem rolagem horizontal) com e2e e print. Texto da interface em português simples.

## Review Focus

1. Mesmo webhook entregue duas vezes → uma mensagem e o não lido conta uma vez (`wamid` único, `on conflict do nothing`).
2. Mensagem só com BSUID (sem `from`) → conversa criada pelo BSUID; a resposta sai com `recipient`; se depois chegar o
   telefone, a mesma conversa ganha o telefone (sem duplicar).
3. Resposta com a janela fechada → 409 `window_closed` antes de chamar a Meta; se a Meta devolver `131047` (corrida), a
   mensagem fica `failed` com "A janela de 24 h fechou: envie um modelo".
4. Mídia que não baixa (erro, >100 MB, ID vencido) → a conversa mostra "Mídia indisponível" com o motivo; o worker tenta
   de novo com espera crescente e desiste depois de 7 dias.
5. Usuário da empresa A pedindo mídia, conversa ou stream da empresa B → 404/403 (o `tenant-access.e2e.test.ts` cobre as
   rotas; a rota de mídia lê por RLS).

---

### Task 1: Referência da Meta + meta-client

**Files:**
- Modify: `docs/10-meta-referencia.md` (nova §15 "Caixa de entrada — validado em 17/12/2026": envio de texto/mídia,
  `context.message_id`, marcar como lido, janela de 24 h e 131047, formatos de entrada por tipo, download de mídia, IDs de
  7/30 dias; ⚠️ indicador de digitação não usado; ⚠️ preço do atendimento depois de 01/10/2026)
- Modify: `packages/meta-client/src/client.ts`, `packages/meta-client/src/http.ts`, `packages/meta-client/src/index.ts`
- Test: `packages/meta-client/src/http.test.ts`, novo `packages/meta-client/src/messages.test.ts`

**Interfaces:**
- Produces (em `MetaAssetsApi`):
  - `sendMessage(phoneNumberId: string, input: SendMessageInput): Promise<SendMessageResult>` com
    `type SendMessageInput = { to?: string; recipient?: string; replyTo?: string } & (
      | { type: 'text'; text: string; previewUrl?: boolean }
      | { type: 'image' | 'video'; mediaId: string; caption?: string }
      | { type: 'document'; mediaId: string; caption?: string; filename?: string }
      | { type: 'audio'; mediaId: string })` — exatamente um de `to`/`recipient`.
  - `markRead(phoneNumberId: string, wamid: string): Promise<void>`
  - `uploadMedia(phoneNumberId: string, file: { data: Buffer; mime: string; filename: string }): Promise<{ id: string }>`
  - `getMedia(mediaId: string): Promise<{ url: string; mimeType: string; sha256: string; fileSize: number }>`
  - `downloadMedia(url: string, maxBytes: number): Promise<Buffer>` (Bearer, sem `appsecret_proof`; aborta acima do limite)
  - `GraphHttp.requestMultipart(...)` e `GraphHttp.download(...)`.

- [ ] Step 1: Testes em `messages.test.ts` com `fetch` falso: corpo exato de texto (`{messaging_product:'whatsapp',
  recipient_type:'individual', to, type:'text', text:{body, preview_url:false}}`), com `context:{message_id}` quando
  `replyTo`; `recipient` no lugar de `to`; documento com `filename`; `markRead` envia `{messaging_product, status:'read',
  message_id}`; `downloadMedia` manda `Authorization: Bearer` e lança `MetaApiError` em 404; recusa corpo > `maxBytes`.
- [ ] Step 2: `pnpm --filter @bm/meta-client test` → falha.
- [ ] Step 3: Implementar; escrever a §15 da docs/10 com as citações do relatório de 17/12.
- [ ] Step 4: Testes passam; `pnpm lint`.
- [ ] Step 5: Commit `feat(meta-client): mensagens de atendimento, marcar como lido e mídia`.

### Task 2: Simulador da Meta

**Files:** Modify `apps/meta-sim/src/sim.ts`; Test `apps/meta-sim/src/sim.test.ts`

**Interfaces:**
- `POST /{phone}/messages` aceita `text|image|video|document|audio` e `status:'read'`; sem mensagem do usuário nas
  últimas 24 h para aquele número (registrada por `/_sim/inbound`) → `131047`; `to` ou `recipient` obrigatório.
- `POST /{phone}/media` (multipart) → `{id}`; `GET /{media-id}` → `{messaging_product,url,mime_type,sha256,file_size,id}`
  com `url` = `<sim>/_sim/media/:id` (exige Bearer).
- `/_sim/inbound` ganha `type` (`text|image|audio|document|location|reaction|interactive`), `media?: {mime, data(base64),
  filename?}`, `userId?` e `noPhone?: true` (manda só BSUID); devolve o `wamid` gerado.

- [ ] Step 1: Testes: texto fora da janela → 131047; dentro → wamid; mídia sobe e baixa igual; GET de mídia sem token → 401;
  inbound `noPhone` sem `from`/`wa_id` e com `from_user_id`.
- [ ] Step 2–4: falha → implementar → passa.
- [ ] Step 5: Commit `feat(meta-sim): atendimento, janela de 24 h e mídia`.

### Task 3: Banco e permissões

**Files:**
- Create: `packages/db/migrations/0014_inbox.sql`; Modify `packages/db/src/schema.ts`, `packages/db/src/db.test.ts`
  (`media_download_queue` em `RLS_EXEMPT`)
- Modify: `packages/shared/src/rbac.ts` (+ teste)

**Interfaces (tabelas):**
- `conversations(id, tenant_id, phone_number_id → phone_numbers, wa_user_id text null, wa_phone text null, profile_name,
  status 'open'|'closed', assigned_user_id → users null, last_inbound_at, last_message_at, last_preview text,
  unread_count int, created_at, updated_at)`; check `wa_user_id is not null or wa_phone is not null`; únicos parciais
  `(phone_number_id, wa_user_id)` e `(phone_number_id, wa_phone)`; índice `(tenant_id, last_message_at desc)`.
- `inbox_media(id, tenant_id, meta_media_id, mime_type, sha256, size_bytes, filename, storage_key, status
  'pending'|'stored'|'failed', error, created_at)`.
- `inbox_messages(id uuid, tenant_id, conversation_id, direction 'in'|'out'|'note', wamid text unique null, type text,
  body text, payload jsonb default '{}', media_id → inbox_media null, reply_to_wamid, status text, error_code int,
  error_message, sent_by → users null, created_at)`; índice `(conversation_id, created_at)`.
- `media_download_queue(media_id pk → inbox_media, tenant_id, attempts int, next_at timestamptz)` — sem RLS.
- `quick_replies(id, tenant_id, shortcut text check '^[a-z0-9-]{1,30}$', body text ≤ 4096, created_by, timestamps,
  unique(tenant_id, shortcut))`.
- RBAC: permissões `inbox.read` (owner, operator, viewer, agent), `inbox.reply` (owner, operator, agent), `inbox.manage`
  (owner, operator; respostas rápidas e atribuir a outro). Novo papel `agent` em `ROLES` com `inbox.*` exceto manage e as
  leituras `tenants.read`, `contacts.read`, `templates.read`, `campaigns.read`; `MEMBER_AS.agent = 'agent'`.

- [ ] Step 1: Testes do banco (RLS, drift, índice em FK) e `rbac.test.ts`: `can('agent','inbox.reply') === true`,
  `can('agent','campaigns.write') === false`, `can('viewer','inbox.reply') === false`.
- [ ] Step 2–4: falha → migration + schema + rbac → passa (`pnpm --filter @bm/db test`, `pnpm --filter @bm/shared test`).
- [ ] Step 5: Commit `feat(db): conversas, mensagens, mídia e respostas rápidas (0014)`.

### Task 4: Entrada pelo webhook e eventos

**Files:**
- Create: `apps/api/src/inbox/inbox-ingest.ts`, `apps/api/src/inbox/inbox-events.service.ts`
- Modify: `apps/api/src/campaigns/message-handlers.ts` (chama a ingestão; status também para `inbox_messages`), `app.ts`
- Test: novo `apps/api/src/test/inbox.e2e.test.ts`

**Interfaces:**
- `ingestInbound(tx: Tx, tenantId: string, value: Value, m: Value, opts: { pepper: string }): Promise<{ conversationId:
  string; inserted: boolean } | null>` — acha `phone_numbers` por `metadata.phone_number_id`; casa a conversa por BSUID
  ou telefone e completa o que faltar; grava a mensagem por tipo (texto/legenda/título em `body`; localização, contatos,
  `button_reply`/`list_reply` ids, emoji e `message_id` da reação, `errors` do unsupported em `payload`); mídia cria
  `inbox_media` + fila; `context.id` igual a um `campaign_recipients.wamid` grava `payload.campaign {id, name}`;
  `inserted` só soma `unread_count`, atualiza `last_inbound_at`/`last_message_at`/`last_preview` e reabre se fechada.
- Opt-out continua no handler; quando suprime, insere nota de sistema `direction 'note'`, `type 'system'`, "Pediu para não
  receber mais mensagens de marketing".
- Status: sem `campaign_recipients` com o wamid → atualiza `inbox_messages` (mesmo `RANK`, nunca regride; `failed` grava
  código e texto; `131047` usa "A janela de 24 h fechou: envie um modelo").
- `notifyInbox(tx: Tx, tenantId: string, conversationId: string): Promise<void>` → `select pg_notify('inbox', json)`.
- `InboxEvents` (Nest): um `sql.listen('inbox')`; `subscribe(tenantId, fn): () => void`.

- [ ] Step 1: Testes (webhook assinado do sim → processador): texto cria conversa com nome do perfil e não lido 1; o mesmo
  payload de novo não duplica; imagem cria mídia pendente e fila; `noPhone` cria por BSUID e um segundo com telefone
  completa a mesma conversa; reação, localização e `button_reply` gravados; resposta a um disparo traz `payload.campaign`;
  "sair" suprime e grava a nota; status `read` de uma mensagem da caixa atualiza o status.
- [ ] Step 2–4: falha → implementar → passa.
- [ ] Step 5: Commit `feat(caixa): conversas a partir do webhook, status e eventos`.

### Task 5: Mídia (download, guarda e entrega)

**Files:**
- Create: `apps/api/src/inbox/media-store.ts`, `apps/api/src/inbox/media-worker.service.ts`
- Modify: `apps/api/src/config/config.ts` (`INBOX_MEDIA_DIR` padrão `tmpdir()/bm-inbox-media`,
  `INBOX_MEDIA_MAX_BYTES` 100 MB, `INBOX_MEDIA_WORKER_ENABLED`), `deploy/docker-compose.prod.yml` e `docker-compose.vps.yml`
  (volume `bm-inbox-media` em `/data/inbox-media`)
- Test: `apps/api/src/test/inbox.e2e.test.ts`

**Interfaces:**
- `MediaStore { put(tenantId, id, data: Buffer): Promise<string>; open(key): ReadStream; remove(key) }` (disco; arquivo
  `<tenant>/<id>`, sem extensão; interface pronta para R2 depois).
- `MediaWorker.drainOnce(limit = 10): Promise<number>` — pega a fila com `for update skip locked` onde `next_at <= now()`;
  token/secret pela WABA do número da conversa; `getMedia` → `downloadMedia` → confere `sha256` → `put` → `stored`; erro:
  `attempts+1`, `next_at = now() + 2^attempts min` (máx. 6 h); depois de 7 dias da criação vira `failed` com o motivo.
- Rota `GET /tenants/:tenantId/inbox/media/:mediaId` (`inbox.read`): lê por RLS, `Content-Type` do registro,
  `Content-Disposition` com o nome sem acento, `Cache-Control: private, max-age=86400`; pendente → 404 `media_pending`.

- [ ] Step 1: Testes: imagem do sim baixada e servida igual (bytes e tipo); sha256 diferente → tenta de novo; erro com
  `created_at` há 8 dias → `failed`; outra empresa → 404.
- [ ] Step 2–4: falha → implementar → passa.
- [ ] Step 5: Commit `feat(caixa): download e entrega da mídia recebida`.

### Task 6: API da caixa

**Files:**
- Create: `apps/api/src/inbox/inbox.service.ts`, `apps/api/src/inbox/inbox.controller.ts`,
  `apps/api/src/inbox/quick-replies.service.ts`
- Modify: `apps/api/src/app.ts`
- Test: `apps/api/src/test/inbox.e2e.test.ts`

**Interfaces (todas sob `/tenants/:tenantId`):**
- `GET inbox/conversations?filter=mine|unassigned|all|closed&phoneNumberId&q&before` (`inbox.read`) → `{ data:
  ConversationView[], next }`, 30 por página, ordem `last_message_at desc`; `ConversationView` = conversa + `windowEndsAt`
  (`last_inbound_at + 24h` ou null) + telefone do número + nome do atendente.
- `GET inbox/conversations/:id/messages?before` (`inbox.read`) → 50 por página, com `media {id,status,mime,filename,size}`.
- `POST inbox/conversations/:id/messages` (`inbox.reply`): JSON `{type:'text', text, replyTo?}` ou
  `{type:'template', templateId, variables, templateParams?}`; multipart (`file` + `caption`) para mídia, limite pelo tipo
  (imagem 5 MB, vídeo/áudio 16 MB, documento 100 MB; tipos da Task 1). Grava `out` com `status 'sending'`, envia, grava o
  wamid. Janela fechada e tipo ≠ template → 409 `window_closed`. Modelo: empresa aprovada, modelo `APPROVED`, contato não
  suprimido para MARKETING, saldo (débito ao preço do plano com lock).
- `POST inbox/conversations/:id/read` (`inbox.read`): zera não lido; `markRead` do último wamid de entrada (sem falhar).
- `PUT inbox/conversations/:id/assignee {userId|null}` (`inbox.reply` para si; outro usuário exige `inbox.manage`; o
  usuário precisa ser membro da empresa ou da equipe) — auditado `conversation.assign`.
- `POST inbox/conversations/:id/close` | `/reopen` (`inbox.reply`) — auditado.
- `POST inbox/conversations/:id/notes {text}` (`inbox.reply`) → `direction 'note'`.
- `GET|POST|PUT|DELETE inbox/quick-replies` (leitura `inbox.read`, escrita `inbox.manage`) — auditado.
- `GET inbox/stream` (`inbox.read`): SSE (`text/event-stream`, `X-Accel-Buffering: no`), `event: conversation` com
  `{conversationId}`, comentário a cada 25 s; fecha a inscrição quando a conexão cai.
- `GET inbox/summary` (`inbox.read`) → `{ unread: number, mine: number }` para o selo do menu.

- [ ] Step 1: Testes: lista com filtros e busca; responder texto dentro da janela (sim recebe `to` ou `recipient`); fora →
  409; corrida 131047 → `failed` com o texto da janela; imagem enviada por multipart (sim recebe o upload e `image.id`);
  modelo fora da janela cobra a carteira; modelo para suprimido → 409; atendente pega para si mas não atribui a outro;
  fechar/reabrir e a próxima mensagem do cliente reabre; nota não sai para a Meta; resposta rápida com atalho repetido →
  409; SSE recebe o evento de uma mensagem nova (lê o primeiro `event:` com timeout de 3 s).
- [ ] Step 2–4: falha → implementar → passa (o teste de rotas por empresa pega as rotas novas sozinho).
- [ ] Step 5: Commit `feat(caixa): API de conversas, envio, atribuição, notas, respostas rápidas e tempo real`.

### Task 7: Tela Conversas

**Files:**
- Create: `apps/web/src/pages/inbox/InboxPage.tsx`, `ConversationList.tsx`, `ConversationThread.tsx`, `Composer.tsx`,
  `MessageBubble.tsx`, `QuickRepliesModal.tsx`; `apps/web/src/lib/inbox.ts` (+ `inbox.test.ts`)
- Modify: `apps/web/src/App.tsx` (`/conversas`, `/conversas/:conversationId`; admin: aba "Conversas" em `TenantDetail`),
  `components/Layout.tsx` (item "Conversas" primário com selo de não lidas), `lib/types.ts`, `lib/queries.ts`
- Test: `apps/e2e/tests/inbox.spec.ts` (+ `seedInbox` em `apps/e2e/src/helpers.ts`)

**Interfaces:**
- `lib/inbox.ts`: `windowState(windowEndsAt: string | null, now: Date): { open: boolean; label: string }` ("Janela aberta:
  responde até 14:32" / "Janela fechada: envie um modelo"); `bubbleTime`, `statusIcon(status)`;
  `expandShortcut(text, replies)` (texto começando com `/atalho` vira o corpo).
- `useInboxStream(tenantId)`: `EventSource` em `/api/v1/tenants/:id/inbox/stream`; a cada evento invalida a lista, a
  conversa aberta e o resumo; com a aba escondida e mensagem nova de entrada, `Notification` (se permitido) e título
  "(3) Vendra"; reconecta sozinho.
- Layout: computador = lista (filtros Minhas/Sem atendente/Todas/Fechadas, busca, número) + conversa; celular = uma coluna,
  conversa em rota própria com "Voltar". Conversa: cabeçalho (nome, telefone, número, atendente, fechar), balões com hora
  e ✓/✓✓/lido/falhou (motivo), mídia (imagem, áudio com player, vídeo, documento com nome e tamanho, localização com link
  do mapa, contato, reação, "Mídia indisponível"), nota em amarelo, "Resposta ao disparo X", aviso de opt-out. Composer:
  texto (contador 4096), anexo, "/" abre respostas rápidas, aba "Nota interna"; janela fechada troca o composer pelo
  seletor de modelo (reaproveita a prévia do assistente).

- [ ] Step 1: Testes unitários de `windowState`/`expandShortcut`; e2e com conversas semeadas no banco (o servidor de e2e
  não fala com a Meta): lista + conversa nos 3 tamanhos sem rolagem lateral; filtros; nota interna aparece; janela fechada
  mostra o seletor de modelo; atribuir a si; respostas rápidas criadas e usadas com "/"; prints `conversas-lista`,
  `conversas-conversa`, `conversas-janela-fechada`, `conversas-respostas-rapidas`.
- [ ] Step 2–4: falha → implementar → passa (`pnpm --filter @bm/web build` antes do e2e).
- [ ] Step 5: Commit `feat(painel): caixa de entrada com conversas em tempo real`.

### Task 8: Fechamento

**Files:** `docs/03-modelo-de-dados.md` (§4.12), `docs/04-endpoints.md` (§1.11 Caixa), `docs/05-roadmap.md` (§7 F2),
`docs/00-decisoes-discovery.md` (D-07 reaberto pela D-17: registrar), `CLAUDE.md`.

- [ ] Step 1: `pnpm lint && pnpm typecheck && pnpm test && pnpm e2e` verdes.
- [ ] Step 2: Docs + commit `docs: fechamento do F2`.
- [ ] Step 3: PR para o master com o CI verde; merge **só com ok do Yuri**; conferir no staging (migration 0014, volume de
  mídia criado, `/inbox/stream` abre pelo proxy sem buffer) com uma mensagem do meta-sim.
