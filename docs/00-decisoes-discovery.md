# 00 — Registro de Decisões (Discovery)

> Status: **aguardando aprovação** · Fonte: entrevista de discovery (perguntas 1–14)
> Convenção: cada decisão tem um ID (`D-xx`) referenciado nos demais documentos.

| ID | Tema | Decisão | Consequência principal |
|---|---|---|---|
| D-01 | Modelo de negócio | **BSP (Solution Partner) como destino; entrada como Tech Provider.** | Plataforma nasce preparada para linha de crédito, mas opera inicialmente com pagamento por WABA. Troca de modo é configuração. |
| D-02 | Propriedade dos ativos | **Business Portfolios e WABAs pertencem aos clientes.** O operador (você) acessa por mecanismos oficiais. | Sem BMs próprias para disparo em nome de terceiros. |
| D-03 | Origem dos contatos | **Base própria de cada cliente**, enviada em planilha/TXT. Importação com validação, deduplicação, supressão e **declaração de origem obrigatória**. | Cliente = controlador (LGPD); você = operador. |
| D-04 | Usuários da plataforma | **Uso exclusivo do operador.** Clientes não acessam a plataforma. | Sem portal do cliente (seção 13 e Fase 11 do prompt original removidas). RBAC mínimo para operadores futuros. |
| D-05 | Conexão das BMs | **Embedded Signup como padrão**, compartilhamento por parceria como alternativa. **Proibido armazenar login/senha do Facebook** ou automatizar login. Clientes sem BM criam a sua dentro do Embedded Signup. | Provisioning Engine com dois caminhos; campanha de migração dos ~200 clientes atuais. |
| D-06 | Escala | Arquitetura em 3 patamares: **Lançamento (≤500 clientes, ≤1M destinatários/dia)**, Crescimento (≤3.000 / ≤6M), Grande escala. Cada patamar comprovado por teste de carga. | Escala horizontal por workers sem estado; tabelas de mensagens particionadas desde o dia 1. |
| D-07 | Respostas dos contatos | **Não são atendidas (opção A).** Opt-out automático, respostas registradas e contabilizadas, botão opcional de contato no template. Opção B (auto-resposta) fica disponível como flag futura. | Sem módulo de inbox. Sem custo de mensagens de serviço. |
| D-08 | Templates | **Biblioteca de modelos com variáveis** + submissão em lote para a WABA de cada cliente + acompanhamento de status/categoria/qualidade. Texto personalizado como exceção. | Módulo Template Manager. |
| D-09 | Cobrança | **Fora da plataforma.** Meta é paga com **cartão da empresa do operador**, configurado no billing da Meta de cada WABA (não na plataforma). Plataforma registra **custo por cliente**, com **teto opcional** e alertas de falha de pagamento. | Tabelas `subscriptions`/`billing_events` removidas; entram `pricing_rates` e `cost_daily`. Nenhum dado de cartão armazenado. |
| D-10 | Equipe | **1 desenvolvedor (operador) + Claude.** | Simplicidade operacional máxima: monólito modular + workers, serviços gerenciados, sem Kubernetes no início. |
| D-11 | Prazo | **O quanto antes.** MVP 1 (4–6 semanas) para cliente urgente e piloto; MVP 2 (+4–6 semanas) para migração em escala. | Trilha de aprovação Meta começa na semana 1, em paralelo ao código. |
| D-12 | Estado atual | Hoje usa ferramenta não oficial (Evolution). **Não há empresa verificada nem app Meta.** Migração para API oficial (Cloud API). | Verificação da empresa + criação do app + App Review são caminho crítico. |
| D-13 | Números | **Operador fornece números virtuais**, **um número ativo por cliente** (um número só pode estar em uma WABA por vez). Contratação sob demanda; reuso apenas após saída do cliente e **quarentena**. **Rodízio de números entre BMs: fora de escopo.** | Módulo Number Inventory; provedor precisa entregar código de verificação por API. |
| D-14 | Retenção | **Dados mantidos até o operador excluir.** Isolamento rígido por cliente (dados de um cliente nunca usados por outro). Exclusão por cliente/campanha/período sob demanda. Histórico antigo vai para arquivamento barato e consultável. | Arquivamento particionado por cliente para permitir exclusão; recomendação de contrato de tratamento de dados (DPA) com cada cliente. |
| D-16 | Hospedagem do MVP | **VPS (docker compose) no MVP e piloto**, em vez de AWS. Condições: backup contínuo fora da VPS com restauração testada, servidor endurecido atrás da Cloudflare, monitor externo com alerta; plataforma isolada da Evolution. AWS/serviços gerenciados ficam como evolução (primeiro passo: banco gerenciado). | Custo inicial ~US$ 30–80/mês; Terraform AWS substituído por script de provisionamento + deploy via GitHub Actions (SSH, GHCR); sem KMS no início (chave mestra fora do banco). |
| D-16a | Deploy na VPS (2026-11-16) | Staging na **VPS BMS** (Hostinger, que já roda **Coolify**). O deploy usa a Coolify em vez de SSH: GitHub Actions → imagem no GHCR → `POST /api/v1/deploy` da Coolify. Chave mestra em `MASTER_KEY` (variável da Coolify + cofre), fora do banco. Domínio `*.179-197-76-7.sslip.io` (gerado pela Coolify) até haver domínio próprio. | A VPS BMS divide o host com pilhas não oficiais (Vendra/Evolution, copy-whats/Baileys) → **somente staging**, sem tokens de clientes reais. A VPS de produção é decidida antes do piloto. Runbook em `deploy/README.md`. |
| D-16b | Deploy por SSH com comando forçado (2026-11-16) | Substitui o gatilho da Coolify de D-16a. GitHub Actions publica as imagens no GHCR e chama `ssh deploy@VPS "deploy <sha>"`; a chave dedicada só executa `/usr/local/sbin/bm-deploy` (`restrict` + `command=`). O token do GHCR é o `GITHUB_TOKEN` do job, passado pelo stdin, e expira com ele. A Coolify continua como proxy/TLS (Traefik + Let's Encrypt). | Configurar a Coolify exigiria passos manuais no painel (registry com PAT, recurso, token) num host com produção de terceiros, e migrar a pilha já no ar. O novo caminho é todo versionado (`deploy/bm-deploy.sh`) e a ponte manual usa o mesmo script. |
| D-17 | SaaS self-service (2026-12-17) | O cliente se cadastra e opera sozinho na **Vendra**. **Substitui D-04** (sem portal), **D-07** (sem inbox) e **D-09** (sem faturamento). | Área do cliente em `/app`, área da equipe em `/app/admin`; papéis do cliente (dono, admin, atendente, leitura) sem as permissões exclusivas da plataforma. Spec: `docs/superpowers/specs/2026-12-17-vendra-saas-design.md`. |
| D-18 | Cobrança | Plano mensal + **carteira pré-paga** debitada por mensagem enviada; créditos de IA à parte. Dinheiro em milésimos de real. | Tabelas `plans`, `subscriptions`, `wallet_ledger`, `ai_credit_ledger` (migration 0009). |
| D-19 | Gateway | O do Yuri, integrado **por último** (F6). Até lá, plano e saldo são lançados pelo admin, com nota e auditoria. | Tela Cobrança na ficha da empresa. |
| D-20 | Entrada e aprovação | Cadastro aberto; o 1º disparo só libera depois da **aprovação** da equipe (CNPJ, site, origem dos contatos). | `tenants.approval_status`; `campaigns.start` responde 409 `tenant_not_approved`. |
| D-21 | Ordem das fases | F0 base SaaS → F1 disparo completo → F2 inbox → F3 automações + CRM → F4 recuperação → F5 IA → F6 cobrança/gateway. | Roadmap §7. |
| D-22 | Landing page | Voltada a infoprodutores e e-commerce; site estático pré-renderizado em `/`. | `apps/site`. |
| D-23 | Empresas e projetos | Uma empresa por conta, com **projetos** (pastas para listas, modelos, disparos e números). O modelo permite vários tenants por usuário. | `tenant_members`, `projects`, `project_id` nas tabelas de ativos. |
| D-24 | Números por cliente | Vários números por cliente, até o limite do plano. Sem lógica de substituir número derrubado. **Substitui D-13** (1 número). | Limite `numbers` do plano. |
| D-25 | Origem do número | O do próprio cliente (padrão) ou comprado conosco (Twilio), cobrado à parte. | — |
| D-26 | Marca | **Vendra** (nome, logo, domínio do projeto `~/Documentos/www/vendra`), com layout novo. | Tema "Vendra Noite" no painel e no site. |
| D-27 | Conexão | Embedded Signup (app Vendra, Tech Provider) como padrão; **app próprio do cliente** como conexão reserva. | — |
| D-28 | Recuperação de vendas | A plataforma **intermedeia** o pagamento (PIX, saldo, saques). **Pré-requisito da F4b:** parecer de contador/advogado sobre enquadramento como instituição de pagamento. | F4b bloqueada até o parecer. |
| D-15 | Documentação Meta | `developers.facebook.com` indisponível neste ambiente. **Autorizado** seguir com fontes de parceiros, marcando itens como **⚠️ a validar**. | Lista de validação em `09-pendencias-meta.md`, a fechar antes da implementação de cada integração. |

## Fora de escopo (decisões explícitas)

- Portal/dashboard para clientes (D-04).
- Faturamento, cobrança, saldo, Pix/boleto (D-09).
- ~~Caixa de entrada / atendimento de respostas (D-07).~~ Reaberto pela D-17: caixa de entrada entregue no F2 (17/12/2026).
- Rodízio de números entre BMs, "aquecimento" artificial, variação de texto para evadir detecção, proxies rotativos, multi-login (D-13 e itens 9/11 do prompt).
- APIs não oficiais (WhatsApp Web, Baileys, Evolution) (D-12).
- Armazenamento de credenciais de contas Facebook (D-05).
- Uso de contatos de um cliente em campanhas de outro (D-14).

> Em 17/12/2026 o Yuri pediu que os recursos da concorrente Revenue ligados a estes itens ficassem documentados
> **em aberto** para decisão dele: ver `docs/12-concorrente-revenue.md` §1 (O-01…O-09).

## Premissas a confirmar

- P-01: Clientes são empresas brasileiras com CNPJ, enviando para destinatários no Brasil.
- P-02: Cada cliente terá, no lançamento, 1 Business Portfolio, 1 WABA e 1 número.
- P-03: Templates majoritariamente de categoria **Marketing**.
- P-04: O operador conseguirá a verificação da própria empresa na Meta.
