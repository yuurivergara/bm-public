# Vendra SaaS: paridade com a Revenue (design)

Data: 17/12/2026. Autor: Musk (com o Yuri). Fontes: `docs/12-concorrente-revenue.md` e as escolhas da página
`decisoes/2026-12-17-saas-paridade-revenue.*`.

## 1. Intenção

A plataforma `bm-public` hoje é uma ferramenta interna de disparo pela Cloud API, usada só pelo operador. Ela passa a
ser um **SaaS self-service chamado Vendra** para competir com a Revenue, a ferramenta de multidisparo mais usada pelo
público-alvo (infoprodutores e e-commerce). O cliente chega pela landing page, cria a conta, conecta o WhatsApp,
dispara, atende, automatiza e recupera vendas sozinho.

O diferencial frente à Revenue é fazer tudo **só pela API oficial**, sem as técnicas de evasão dela. O argumento de
venda é "seu número não cai e sua BM não é banida".

## 2. Decisões (17/12/2026)

| # | Decisão | Substitui |
|---|---|---|
| D-17 | SaaS self-service: o cliente opera sozinho | D-04 (sem portal), D-07 (sem inbox), D-09 (sem faturamento) |
| D-18 | Cobrança: plano mensal + carteira pré-paga debitada por mensagem enviada; créditos de IA à parte | D-09 |
| D-19 | Gateway: o do Yuri, integrado **por último**. Até lá, plano e saldo são ativados manualmente pelo admin | — |
| D-20 | Entrada: cadastro aberto; o 1º disparo só libera depois da **aprovação** do admin (CNPJ, site, origem dos contatos) | — |
| D-21 | Ordem: F0 base SaaS → F1 disparo completo → F2 inbox → F3 automações + CRM → F4 recuperação → F5 IA → F6 cobrança/gateway | — |
| D-22 | Landing page voltada a infoprodutores e e-commerce | — |
| D-23 | Uma empresa por conta, com **projetos** (pastas). O modelo de dados já permite vários tenants por usuário | — |
| D-24 | Vários números por cliente, até o limite do plano. Sem lógica de substituir número derrubado | D-13 (1 número) |
| D-25 | Número: o do próprio cliente (padrão) ou comprado conosco (Twilio), cobrado à parte | D-13 (só operador) |
| D-26 | Marca **Vendra**: nome, logo (etiqueta laranja `#ff7a2f` com o V recortado) e domínio do projeto `~/Documentos/www/vendra`. **Layout novo**, sem herdar o visual de lá | — |
| D-27 | Conexão: Embedded Signup (app Vendra, Tech Provider) como padrão, mais o **app próprio do cliente como conexão reserva** | — |
| D-28 | Recuperação de vendas **intermedeia** o pagamento (PIX gerado pela plataforma, saldo e saques). **Pré-requisito da F4b:** parecer de contador/advogado sobre o enquadramento como instituição de pagamento | — |

Itens da Revenue que dependem de evasão (O-01…O-09) ficam **em aberto** em `docs/12` §1 e não entram neste design.

## 3. Objetivos, não objetivos, antiobjetivos

**Objetivos**
- Paridade com todos os recursos legítimos da Revenue (`docs/12` §2), entregue em fases, cada uma no ar e testada.
- Frontend **totalmente responsivo** (360 px até 1440 px+) e funcional, com testes automatizados em viewport de
  celular e de desktop.
- Visual premium e próprio: escuro, imersivo e temático. A landing page é a vitrine.
- Um acompanhamento visível ao Yuri (página com todas as atividades e um print de validação em cada entrega).

**Não objetivos (agora)**
- Os itens O-01…O-09.
- Um segundo BSP (Gupshup). Fica para avaliar depois da F6.
- App mobile nativo. O painel responsivo cobre o celular.

**Antiobjetivos (seria fracasso mesmo funcionando)**
- O app Vendra perder o status de Tech Provider por abuso de clientes. Por isso: aprovação antes do 1º disparo,
  portão de qualidade e suspensão automática.
- Vazamento entre clientes. RLS em toda tabela com `tenant_id`, sem exceção sem justificativa.
- Telas que quebram no celular ou ações que só funcionam no desktop.

## 4. Restrições (herdadas do CLAUDE.md)

Somente APIs oficiais da Meta; nada de inventar endpoint (validar em `docs/10`, marcar ⚠️). Migrations novas, nunca
editar as publicadas. RLS forçada em toda tabela com tenant. Auditoria na mesma transação. Zod na entrada e
`AppError` na saída. Segredos com `encryptSecret`. Telefones com `normalizePhone` e `maskPhone` em log. Definição
de pronto: lint, typecheck e testes verdes, e CI verde.

## 5. Abordagens consideradas

1. **Escolhida: evoluir o monorepo atual.**
   - Mesma API NestJS e mesmo banco.
   - `apps/web` vira o painel do cliente, com uma área **Admin da plataforma** por papel.
   - Novo `apps/site` para a landing page: React prerenderizado em HTML estático no build, servido pela API em `/`.
     O painel vai para `/app`.
   - Novo `packages/ui` com os tokens e componentes do design system, usados pelos dois.
   - Aproveita o motor de disparo, a capacidade, os webhooks, o Embedded Signup, a RLS e os 220 testes.
2. **LP e painel numa só SPA.** Mais simples, mas a LP carrega o bundle do painel: lenta e ruim para SEO e anúncios.
   Descartada.
3. **Projeto novo (ou partir do repositório Vendra antigo).** Joga fora o motor oficial testado, e o Yuri pediu
   layout novo. Descartada.

## 6. Arquitetura alvo

### 6.1 Identidade e tenancy (F0)
- `users` passa a servir dois públicos: **admin da plataforma** (Yuri e sócio; papéis atuais `owner`/`operator`/`viewer`
  viram `platform_role`) e **usuários de cliente**.
- Nova tabela `tenant_members (tenant_id, user_id, role: owner|admin|agent|viewer)` com RLS. Um usuário de cliente
  enxerga só os tenants em que é membro. O contexto do tenant vem da sessão (tenant ativo), não da URL.
- Cadastro: e-mail + senha → verificação de e-mail (código de 6 dígitos) → cria o tenant (status `pending_approval`) e
  o membro `owner`. O 2FA (TOTP) é obrigatório para admin da plataforma e opcional (incentivado) para cliente, com
  códigos de recuperação.
- Aprovação: fila no Admin; ao aprovar, `tenants.status = active` e o envio é liberado. Antes disso, o cliente pode
  conectar, importar e criar templates, mas não disparar.
- Projetos: `projects (tenant_id, name)`, com vínculo opcional de números, listas, templates, campanhas e automações.

### 6.2 Planos, carteira e créditos (F0 modelo, F6 gateway)
- `plans` (limites: números, usuários, contatos, listas, templates, automações, disparos simultâneos, franquia de
  IA, preço por mensagem) e `subscriptions (tenant_id, plan_id, status, period_end)`.
- `wallet_ledger` (lançamentos imutáveis: recarga, débito de disparo, reserva, estorno de reserva, ajuste manual) e
  `ai_credit_ledger`. O saldo é a soma. Um disparo **reserva** o custo estimado ao iniciar e debita por mensagem
  aceita pela Meta; a reserva não usada volta no fim.
- Até a F6, recargas e assinaturas são lançadas pelo admin (ajuste manual auditado). Na F6, o gateway do Yuri gera
  PIX/cartão, e o webhook de pagamento lança a recarga ou renova o plano.

### 6.3 Disparo completo (F1)
- **Números:** vários por tenant, cada um com saúde (status, qualidade, limite, throughput, último disparo,
  pendências), "Testar número" (mensagem de teste ao WhatsApp do usuário) e tags/projeto.
- **Rampa de limite:** painel do portfolio com tier atual, uso de 7 dias versus "metade do limite", data provável de
  subida e assistente de verificação da empresa (250 → 2K). Regras em `docs/10` §5.
- **Disparos:** rascunho, agendamento (fuso America/Sao_Paulo), **ondas** (lotes por dia ou por janela, com teto),
  vários números do mesmo tenant na mesma operação, divididos igualmente ou com teto por número (sem substituir
  número derrubado: o número que cair sai e a operação pausa a parte dele), "Enviar teste", custo estimado e reserva
  na carteira, pausar, retomar e finalizar (pendentes voltam para a lista), reenvio de `uncertain` com confirmação.
- **Templates ricos:** cabeçalho com mídia (imagem, vídeo, documento, enviados por upload para a Meta), botões com
  variável (URL dinâmica, copiar código), carrossel e oferta com validade. **⚠️ a validar** cada formato em `docs/10`
  antes de implementar; enviar o template para várias WABAs do tenant.
- **Relatórios:** por disparo e por número (enviados, entregues, lidos, falhas por motivo, respostas, opt-outs, custo),
  com gráfico diário e exportação CSV. Relatório comercial com recomendações (texto gerado por regra na F1; por IA na F5).
- **Teste A/B** entre templates aprovados.
- **Conexão reserva (D-27):** conexão `standby` com app próprio do cliente, verificada a cada 6 h (`debug_token`).
  Troca manual com um clique, ou automática quando o principal falha com erro de app/token e a reserva está saudável.
  **⚠️ validar** se dois apps podem ficar inscritos na mesma WABA; se não, a reserva só é inscrita na troca.
- **Compra de número** self-service (Twilio), cobrada na carteira.

### 6.4 Inbox (F2)
Conversas por número (contato × número), mensagens de entrada pelo webhook `messages` (texto, mídia, botão, lista,
localização, contato), janela de 24 h, resposta livre dentro da janela e template fora dela, mídia, atribuição a
atendente, notas, respostas rápidas, tempo real por SSE e notificações.

### 6.5 Automações e CRM (F3)
Motor de fluxos versionado (rascunho/publicado). Gatilhos: mensagem recebida, palavra-chave, resposta de botão, campo
alterado, etapa do negócio mudou, negócio perdido, agendado (intervalo ou horário), manual, iniciado por outra
automação e webhook externo. Blocos: mensagem (template ou livre na janela), aguardar resposta com prazo (dois
caminhos), condição, gravar campo/variável, tag, score, nota, notificação, negócio (criar ou mover), formulário
(WhatsApp Flows, ⚠️ a validar), iniciar outra automação e esperar tempo. Cada lead entra uma vez por execução
(idempotente). CRM: funis com etapas, negócios (ganho, perdido com motivo obrigatório), ficha do lead com linha do
tempo, campos customizados, tags e score.

### 6.6 Recuperação de vendas (F4)
- **F4a:** integrações de checkout (webhooks de venda e pagamento, começando pelos usados por infoprodutores; o
  projeto Vendra antigo já tem Cakto, Coinzz e Shopify como referência), régua de mensagens por evento (PIX gerado e
  não pago, boleto, carrinho, cartão recusado) com atraso, A/B na régua, "quem já pagou nunca recebe cobrança",
  painel de receita recuperada (por mensagem, por dia, por DDD) e falhas com motivo e reenvio.
- **F4b (depois do parecer jurídico e da F6):** PIX gerado pela plataforma, saldo do cliente, saques com taxa
  configurável.

### 6.7 IA (F5)
- Agente de atendimento no inbox, que entende áudio, foto e PDF.
- Commander: assistente que consulta e opera a plataforma por ferramentas, com níveis de autonomia, aprovação de ações
  em lote e auditoria.
- Servidor MCP para o cliente usar com o Claude ou o ChatGPT.
- Tudo debitado em `ai_credit_ledger`.
- Modelo padrão: Claude (decisão do Musk; trocável por configuração).

### 6.8 Admin da plataforma (F0, ampliado por fase)
Fila de aprovação, empresas (status, plano, saldo, suspender ou banir), ajustes de saldo e créditos, avisos em faixa,
changelog, penalidades, auditoria e alertas (e-mail e WhatsApp pelo número da plataforma via Cloud API).

## 7. Visual (design system "Vendra Noir", decisão do Musk)
- **Direção:** escuro e imersivo, com fundo quase preto aquecido (tons de carvão com um toque de laranja) e o laranja da
  marca como único acento forte. Brilhos e gradientes radiais discretos como "luz de palco", tipografia display
  grande e números em destaque. Deve ser bem diferente do painel da Vendra antiga.
- **Landing page:** hero com uma cena viva (mensagens disparando em ondas, tier subindo), seções de dor e solução,
  recursos, comparação "API oficial × não oficial", rampa de limite, recuperação de vendas, planos, FAQ, CTA e rodapé
  com termos e privacidade. Animações com `prefers-reduced-motion` respeitado.
- **Painel:** sidebar recolhível (vira barra inferior ou gaveta no celular), cards densos, tabelas que viram lista no
  celular, alvos de 44 px, foco visível e contraste AA. O tema claro fica opcional; o escuro é o padrão.
- Skills: `frontend-design` para a direção e revisão visual de cada tela.

## 8. Testes
- API: harness atual (banco isolado por suíte), um teste por regra de negócio e por endpoint novo, RLS testada para
  cada tabela nova.
- meta-sim: ampliado para mensagens recebidas, mídia, templates ricos, conexão reserva e erros de app.
- Web e site: Vitest para lógica e **Playwright** para fluxos ponta a ponta em 3 viewports (390×844, 768×1024,
  1440×900), com checagem de overflow horizontal e prints que alimentam o acompanhamento.
- CI: os jobs atuais + e2e Playwright contra API + meta-sim.

## 9. Acompanhamento
Página (artifact) com todas as atividades por fase (pendente, em andamento, pronta), com o print de validação de cada
entrega pronta (celular e desktop). É atualizada a cada entrega.

## 10. Riscos
- Abuso de clientes atingindo o app Tech Provider → aprovação, portão de qualidade, suspensão automática e termos de uso.
- Intermediação de pagamento (F4b) → parecer jurídico antes.
- Domínio `vendra.comano.com.br` hoje serve o Vendra antigo, em outro servidor → migrar o DNS só no lançamento, com o
  Yuri. O Embedded Signup exige o domínio cadastrado na configuração do app.
- Escopo grande → fases curtas, cada uma no ar antes da próxima.

## 11. Deixado ao construtor
Nomes de tabelas e rotas, divisão de componentes, bibliotecas de gráfico e animação (UMD/ESM leves), formato
exato do relatório, textos da landing page (sem depoimentos ou números inventados).
