# 12 — Concorrente de referência: Revenue (revenuemultidisparo.com)

Levantamento feito em 17/12/2026, a pedido do Yuri, para deixar a plataforma "à altura da Revenue", que é a ferramenta
de disparo mais usada pelo público-alvo.

**Fonte e método.** O site é uma SPA em Vue e o HTML chega vazio sem JavaScript. Os textos abaixo foram lidos no bundle
público de traduções do painel (`/assets/i18n-*.js`, cerca de 520 KB), que contém o texto de todas as telas, inclusive as
de administração. As citações entre aspas são literais. Não houve login nem acesso a nada além dos arquivos públicos.
O bundle mostra o que o produto **oferece**. Não dá para saber, por ele, quanto de cada recurso é usado.

O documento tem duas partes:

- **§1 Itens em aberto.** Recursos da Revenue que não construímos. Cada um descreve o que ela faz, por que ficou de fora
  e o que oferecemos no lugar. **A decisão sobre eles é do Yuri e está em aberto.**
- **§2 Paridade.** Recursos legítimos da Revenue e a nossa situação. É a entrada do plano de produto.

---

## 1. Itens em aberto (decisão do Yuri)

**Posição do Musk.** Estes itens servem para contornar a fiscalização da Meta (antispam, limites, revisão de contas) ou
para operar contas de terceiros fora dos canais oficiais. Eu não implemento nenhum deles. A decisão de produto continua
sendo sua. Por isso cada item fica registrado aqui com o status **🔓 em aberto**, e não como "descartado".
Hoje o `CLAUDE.md` e o `docs/00-decisoes-discovery.md` (D-05, D-12, D-13) os listam como fora de escopo.

**Por que o risco é maior para nós do que para a Revenue.** Nós somos **Tech Provider** com o app Vendra, aprovado no
App Review em 01/12/2026. A Meta enxerga todas as contas que entram pelo nosso app como um conjunto. Um padrão de evasão
repetido em vários clientes pode levar à restrição do **app**, e com ele param **todos os clientes ao mesmo tempo**. A
Revenue distribui esse risco entre as BMs dos clientes e o pool de "BM Fixa" dela. O próprio painel dela mostra o custo
disso: há telas para "WABA banida", "Restrito", "Contas recusadas pela Meta" ("o reconvite dela fica bloqueado por 7
dias"), "Perfis travados" e "Bloqueio temporário da Meta (6 h)".

### O-01 · Aquecimento de números por "lista travada (infinita)"

- **O que eles fazem.** Uma operação especial, "🔥 Aquecimento de Números", dispara templates de vários números e de
  várias BMs ("({numbers} números × {bms} BMs)") para uma lista marcada como "travada (infinita)": "{n} contatos ·
  reutilizável", "Listas infinitas: só é possível combinar com outras infinitas". A velocidade é baixa de propósito:
  "TPS baixo aquece devagar e com menor risco de bloqueio. Padrão: 10." Cada número ganha um selo de status:
  "Aquecendo", "Aquecida" ou "Sem aquecimento".
- **Como funciona.** Os mesmos destinatários recebem mensagens repetidamente para gerar volume e entregas e, com isso,
  subir o limite de mensagens do portfolio.
- **Por que não construímos.** É volume fabricado para manipular o tier, que a Meta calcula sobre "high-quality
  messages" a usuários únicos (docs/10 §5). Isso também afeta quem recebe: são sempre as mesmas pessoas (amigos, chips
  próprios ou uma base comprada) recebendo marketing repetido. Está listado como "aquecimento artificial" em D-13 e R-15.
- **O que oferecemos no lugar.** Uma **rampa oficial**:
  - assistente de verificação da empresa, que leva o portfolio de 250 direto para 2.000;
  - painel do tier, mostrando quanto falta para atingir "metade do limite em 7 dias", que faz a Meta subir um nível em
    até 6 h;
  - ondas diárias dimensionadas para a base real do cliente, com opt-in;
  - pausa automática quando a qualidade cai.
- **Status:** 🔓 em aberto.

### O-02 · Rodízio de números e BMs dentro da operação

- **O que eles fazem.** Uma operação usa vários números ("Instâncias Remetentes") em "Blocos de 3" ("3 números disparam
  juntos. Quando terminam a parte deles, entram os 3 seguintes") ou "Um por um". O painel mostra "{n} BM(s) em rotação",
  "Teto por Número" e "Com ritmo para não parecer robô na Meta (intervalo entre itens e teto por BM e por WABA)". Números
  descartados por erro da Meta são substituídos pelos seguintes ("Iam sair por instâncias descartadas por erro da Meta e
  voltaram para a lista de origem"). Ao fim da sua parte, "a foto de perfil do WhatsApp dele é trocada por esta".
- **Por que não construímos.** O objetivo declarado é espalhar o volume para não ser detectado ("para não parecer robô")
  e continuar disparando depois que um número é derrubado. Isso é evasão. D-13 diz: "Rodízio de números entre BMs: fora
  de escopo".
- **O que oferecemos no lugar.** Vários números **na WABA do próprio cliente** são legítimos e a Meta permite. Só que o
  limite é do portfolio e não aumenta com mais números, e cada número já suporta 80 msg/s. Podemos rever a regra de um
  número ativo por cliente (D-13) para casos reais, como marcas ou filiais diferentes, sem a lógica de substituir número
  derrubado.
- **Status:** 🔓 em aberto.

### O-03 · Variação de texto (spintax)

- **O que eles fazem.** "Use {opção 1|opção 2} para variar o texto e {{nome}} para os dados do lead. Cada lead recebe uma
  combinação." Há também o botão "Adicionar variação".
- **Por que não construímos.** Variar o texto para que mensagens em massa não pareçam iguais serve para fugir dos filtros
  de spam. Está listado como "variação de texto para evadir detecção" no CLAUDE.md. Na API oficial o efeito é pequeno,
  porque o texto do template é fixo e aprovado pela Meta. A variação só alcança as variáveis ou o WhatsApp Web (O-06).
- **O que oferecemos no lugar.** Personalização por variáveis (nome, pedido, link), que já existe, e **teste A/B entre
  templates aprovados** para descobrir qual converte mais. A própria Revenue tem isso: "cada venda recebe só uma delas, em
  rodízio".
- **Status:** 🔓 em aberto.

### O-04 · Robô no navegador (AdsPower + IA) dentro do Facebook do cliente

- **O que eles fazem.** Um "Agent" desktop "Conecta o AdsPower da sua máquina ao servidor Revenue CRM. Automatiza
  cobranças, escaneia BMs e gerencia cartões direto pelo desktop." O "Bot com IA" executa quatro rotinas: "Convite da BM
  Fixa", "Criação da conta do WhatsApp", "Descobrir BMs (leitura)" e "Cadastro do cartão". Há uma tela de suporte para
  perfis travados por "tela de login (30 min)", "proteção de rede que não respondeu (15 min)", "Facebook num idioma que o
  Agent não lê (24 h)" e "bloqueio temporário da Meta (6 h)", além de exigências como "proxy de qualidade" e "2FA já
  ativado e usado".
- **Por que não construímos.** O AdsPower é um navegador antidetecção, feito para operar várias contas sem que a
  plataforma perceba (multi-login). O robô age dentro da sessão logada do Facebook do cliente, inclusive para cadastrar
  cartão de pagamento. Isso fere D-05 ("nunca armazenar login/senha de Facebook de clientes"), o item "multi-login" do
  CLAUDE.md e os termos da Meta sobre acesso automatizado.
- **O que oferecemos no lugar.** **Embedded Signup**, o fluxo oficial (S7, já implementado): o cliente conecta a BM e a
  WABA em cerca de 5 minutos pelo popup da própria Meta, e o cartão é cadastrado por ele no WhatsApp Manager. Também temos
  o **app próprio do cliente** como alternativa e como reserva, decidido em 17/12/2026.
- **Status:** 🔓 em aberto.

### O-05 · Pool de "BM Fixa" da plataforma como parceira das contas dos clientes

- **O que eles fazem.** "Business Managers da plataforma adicionadas como parceiras das contas dos clientes. No
  onboarding, uma é escolhida por round-robin (a usada há mais tempo primeiro) e as contas do cliente são atribuídas ao
  usuário do sistema dela pela API da Meta." Há saúde por BM: "{streak} recusas seguidas da Meta: fora do rodízio até
  {date}".
- **Por que não construímos.** Na prática são BMs da plataforma operando contas de terceiros, em rodízio para diluir as
  recusas da Meta. O CLAUDE.md lista "BMs próprias para disparar por terceiros". Isso também contraria a memória
  [[socio-opera-painel]]: nunca pela BM do Yuri.
- **O que oferecemos no lugar.** O vínculo oficial de Tech Provider pelo Embedded Signup. A conta continua do cliente e
  a plataforma recebe um token de negócio com permissões explícitas.
- **Status:** 🔓 em aberto.

### O-06 · WhatsApp Web não oficial (Baileys)

- **O que eles fazem.** Números "WhatsApp Web (não oficial)", conectados por QR code ou código de pareamento, vendidos
  como plano à parte ("Números WhatsApp Web ilimitados (não oficial)") e com "Preço por mensagem no WhatsApp Web". A tela
  explica: "Sem janela de 24h e sem tarifa." O próprio aviso deles diz: "o número pode ser bloqueado, principalmente com
  disparo para quem não conhece você".
- **Por que não construímos.** Viola os termos do WhatsApp e a regra número 1 do projeto ("Somente APIs oficiais da
  Meta", D-12). Ter isso no mesmo produto que um app Tech Provider expõe o app.
- **O que oferecemos no lugar.** Somente a Cloud API. O argumento comercial é o oposto: número que não cai.
- **Status:** 🔓 em aberto.

### O-07 · Checagem em massa de quem tem WhatsApp (checknumber.ai)

- **O que eles fazem.** Uma limpeza do tipo "Deduplicação + Checar WhatsApp: Deduplica e verifica cada número no
  WhatsApp", que consulta um serviço externo e é cobrada em créditos.
- **Por que não construímos.** Consultar em massa se um número tem conta no WhatsApp depende de enumeração não oficial.
  O resultado é usado para limpar bases sem opt-in, o que é sensível pela LGPD, já que o dado indica presença numa rede.
  A Meta já informa o número inválido no próprio envio (131026), e nós já marcamos esse contato.
- **O que oferecemos no lugar.** Deduplicação e validação de formato na importação (já existem) e marcação automática de
  inválidos pelo retorno da Meta.
- **Status:** 🔓 em aberto.

### O-08 · Links de redirecionamento com "cloak" e regras para bots

- **O que eles fazem.** O módulo "Redirect" no plano avançado: "regras para bots, página HTML própria e proxy (cloak)".
  O texto explica "O que rastreadores (WhatsApp, Facebook, Google…) recebem no lugar do destino" e regras por país e por
  sistema.
- **Por que não construímos.** Cloaking mostra uma coisa ao robô de revisão da Meta e outra à pessoa. É a técnica clássica
  para passar conteúdo proibido pela revisão de anúncios e de mensagens, e viola as políticas da Meta.
- **O que oferecemos no lugar.** Encurtador com rastreio de clique (UTM e contagem por campanha), sem conteúdo diferente
  para robôs.
- **Status:** 🔓 em aberto.

### O-09 · Compra de números por provedor de SMS descartável (protocolo sms-activate)

- **O que eles fazem.** "Cadastre seu provedor e cole a sua própria chave para comprar números na WABA", com suporte ao
  "protocolo sms-activate". Há também um aviso sobre números não verificados que ocupam vagas.
- **Por que não construímos.** Provedores do tipo sms-activate vendem números temporários, de uso único, feitos para
  receber um código. A linha some depois e o número não serve de canal estável. Isso combina com o padrão de "trocar o
  número quando cair". O parecer em `docs/11-provedores-de-numeros.md` explica o risco.
- **O que oferecemos no lugar.** Números fixos do operador ou do cliente (Twilio integrado, código por ligação), número
  pré-verificado e coexistência com o app Business do cliente.
- **Status:** 🔓 em aberto.

---

## 2. Paridade: recursos legítimos da Revenue

Legenda da nossa situação: ✅ temos · 🟡 parcial · ❌ não temos.

| Área | O que a Revenue tem (resumo do bundle) | Nós |
|---|---|---|
| **Conta e acesso** | Cadastro de empresa, planos, 2FA "obrigatória para todas as contas", sessões e histórico de logins, usuários por empresa (assentos), códigos de recuperação | 🟡 2FA, sessões e usuários existem, mas só para o operador. Falta cadastro self-service, multiempresa por login e códigos de recuperação |
| **Conexão** | "Nova Conexão", "Descobrir BMs" (robô), Gupshup como segundo provedor, assinatura de webhook em lote | 🟡 Embedded Signup e token manual prontos. Falta o 1º teste real, a conexão de reserva (fallback) e um segundo BSP (Gupshup, a avaliar) |
| **Instâncias (números)** | Lista com qualidade, limite ("{n}/dia"), status (conectado, sinalizado, restrito, banido, sandbox), último disparo, pendências, "Testar números" (6 mensagens ao seu WhatsApp), mover de empresa, tags e projetos | 🟡 Os dados existem (sync e webhooks). Falta tela de saúde, teste de número, tags e projetos |
| **Compra de números** | Por provedor | ✅ Twilio (operador). Falta o fluxo self-service para o cliente |
| **Templates** | Criação com mídia no cabeçalho, botões, carrossel ("Todos os cartões devem ter a mesma estrutura"), oferta com validade, envio para aprovação em várias instâncias, qualidade | 🟡 Criar, sincronizar e excluir com prévia. Falta mídia, botões com variável, carrossel e envio em lote |
| **Operações (disparos)** | Rascunho, agendamento, "Enviar teste", custo estimado e saldo, mídia, limites por modelo, pausar, retomar e finalizar ("quem ainda não recebeu volta para a lista"), colunas e grupos tipo board, relatório comercial com recomendações | 🟡 Assistente de 6 passos, fila, capacidade, pausa por qualidade e acompanhamento ao vivo. Falta agendamento, ondas, teste, custo, mídia, board, relatório e reenvio de `uncertain` |
| **Leads** | Listas, importação XLSX/CSV, deduplicação, listas por país, tags, projetos e pastas, ficha do lead com linha do tempo e score | 🟡 Importação com prévia, deduplicação, supressão e consentimento. Falta tags, projetos, ficha e score |
| **Live Inbox** | "Atendimento humano e inteligência artificial num só lugar", janela de 24 h, IA que "ouve o áudio e lê o comprovante" | ❌ (D-07 fora de escopo, reaberto pela decisão de SaaS) |
| **Automações** | Gatilhos (resposta de botão, campo alterado, negócio mudou de etapa, negócio perdido, execução agendada, iniciado por outra automação, manual) e blocos (mensagem, aguardar resposta com prazo, campo e variável, score, nota, notificação, formulário WhatsApp Flows, condições) | ❌ |
| **CRM** | Funil com etapas, negócios (ganho e perdido com motivo obrigatório), contatos com jornada | ❌ |
| **Recuperação de vendas** | Integração com checkouts, "régua" de mensagens (PIX gerado e não pago), teste A/B na régua, receita por mensagem, DDDs que mais recuperam, reenvio orientado por motivo, saques da recuperação (Pagar.me) | ❌ |
| **IA** | "I.A Commander", um agente que consulta e opera a plataforma com níveis de autonomia, aprovação de ações e auditoria. Servidor **MCP** para usar com ChatGPT ou Claude. Agentes de IA no atendimento. Cobrança de tokens | ❌ |
| **Cobrança** | Planos individual e enterprise, upgrade e downgrade proporcional, slots avulsos, carteira pré-paga por mensagem, tokens de IA, PIX e cartão, renovação automática, sem estorno | ❌ (D-09 fora de escopo, reaberto pela decisão de SaaS) |
| **Administração** | Visão financeira, avisos em faixa no topo, changelog, penalidades (suspender e banir), alertas por WhatsApp para a equipe, e-mails com modelos por evento, agenda de reuniões (/agendar), alertas de segurança | 🟡 Auditoria e usuários. O resto falta |
| **Landing page** | Página de venda com segmentos (ex.: "Clínicas e consultórios") e pedido de acesso | ❌ |

A parte da paridade entra no plano de produto (spec em `docs/superpowers/specs/`), dividida em fases.
