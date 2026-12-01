# Relatos de aceitação de números virtuais na WhatsApp Business Platform (Cloud API / Embedded Signup)

Pesquisa feita em 2026-12-01. Aviso geral: a maioria do material encontrado são blogs de fornecedores (que vendem número ou serviço) e docs de CPaaS. Não achei threads do Reddit nem do Stack Overflow pela busca, e nenhum relato traz contagens ou taxas de aceitação. Separação abaixo: **[DOC]** = documentação oficial (Meta/CPaaS); **[RELATO]** = relato individual em fórum; **[BLOG]** = blog de fornecedor (opinião/marketing).

## 1. Números de Twilio, Telnyx, Vonage, Plivo, DIDWW, Zadarma etc. na Cloud API: o OTP chegou? VoIP/0800 foram recusados? Erros comuns

### Takeaway
A Meta **não proíbe VoIP nem 0800 na Cloud API**: a tabela oficial de tipos de linha marca VoIP, fixo e 0800 como "Standard" para OTP **por ligação** e "Not Recommended" para OTP por SMS. Na prática, o problema relatado é o OTP por SMS não chegar ao número virtual; a saída documentada e mais citada é pedir o código por voz. As causas de recusa documentadas são: número já em uso no WhatsApp (inclusive por dono anterior), número atrás de URA que não recebe ligação internacional, número só de saída, número banido, e limite de tentativas.

### Cited Findings
**Regras oficiais da Meta [DOC]**
- Requisitos do número: ser "owned by you", ter "a country and area code (short codes are not supported)" e "be able to receive voice calls or SMS". A verificação é por "a code sent via an SMS/voice call" (`code_method` = `SMS` ou `VOICE`). Os métodos de adicionar/verificar "do not register the number for Cloud API use", e o registro exige a chamada `register`. — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers.md) (página sem data visível; consultada em 2026-12-01)
- Tabela de tipos de linha da mesma página (resumo): Mobile = Standard (SMS) / Standard (voz), recomendado; Fixed line = Not Recommended / Standard; Freephone (0800/toll-free) = Not Recommended / Standard; **VoIP = Not Recommended (SMS) / Standard (voz)**, com a orientação de confirmar que o provedor aceita OTP internacional e manter o app/dispositivo online; Inbound only = Not Recommended / Standard; Shared cost e Personal number = Not Recommended nos dois; Pager = Not supported; M2M/IoT = Not Recommended nos dois. — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers.md)
- 0800 é aceito, mas número atrás de URA precisa "accept calls from international numbers" e encaminhar a uma pessoa; URA que não recebe a ligação de registro é "not supported". — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers.md)
- "Numbers already in use with WhatsApp cannot be registered unless they are deleted first"; números banidos só depois de desbanir "via the appeal process". Limite de 2 números registrados por portfólio novo, 20 após verificação ou ao atingir 2.000 de limite. — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers.md)
- A página **não** cita restrição por país do número remetente. A única nota de país é que, para destinatários do Brasil e do México, a Cloud API pode ajustar o prefixo extra. — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers.md)

**Twilio [DOC]**
- Aceita número Twilio ou não Twilio. Número não Twilio "must be able to receive SMS or voice calls". Número atrás de URA/"computer-operated phone system" não recebe OTP. Número "only available for outbound" não serve. Número já usado com outro BSP exige WABA nova na Twilio. — [Twilio, Tech Provider Program FAQ](https://www.twilio.com/docs/whatsapp/isv/tech-provider-program/faq)
- Número Twilio só de voz precisa ser configurado para receber o código antes de continuar. — resumo de busca de [Twilio, Register senders using API](https://www.twilio.com/docs/whatsapp/register-senders-using-api.md) (não abri a página inteira)
- Erros da Twilio para registro: **63116** = OTP "was not received by Twilio despite a successful request to Meta" (uma causa listada é erro interno da Meta); **63113** = código não comprova a posse (erro de digitação, tentativas demais, atraso), corrigido esperando e pedindo um código novo; **63110** = número já registrado no WhatsApp fora da Twilio; **63059**/**63111** = número ou WABA "not found"/já em uso. — [Twilio 63116](https://www.twilio.com/docs/api/errors/63116), [63113](https://www.twilio.com/docs/api/errors/63113), [63110](https://www.twilio.com/docs/api/errors/63110), [63111](https://www.twilio.com/docs/api/errors/63111) (conteúdo dos resumos de busca)
- Artigo de suporte: o erro "already registered" aparece quando o número Twilio foi usado no app do WhatsApp por um dono anterior e não foi apagado ao ser liberado. A correção é apagar a conta do WhatsApp naquele número; pode levar "up to 3 minutes" para liberar. — [Twilio Support, Twilio Number Already Registered With a WhatsApp Account](https://support.twilio.com/hc/en-us/articles/10665149551515-Twilio-Number-Already-Registered-With-a-WhatsApp-Account)

**Telnyx / Vonage [DOC]**
- Telnyx: o número existente pode ser registrado "if they can receive the one-time verification code". Não pode já estar no WhatsApp Business App ou pessoal. Fixo é verificado por ligação. Erro comum listado: "This phone number is already connected to WhatsApp Business API" (registrado com outro BSP). — [Telnyx, Embedded signup](https://developers.telnyx.com/docs/messaging/whatsapp/embedded-signup); [Telnyx release notes](https://telnyx.com/release-notes/whatsapp-business-messaging-telnyx-numbers) (via resumo de busca)
- Telnyx, base de conhecimento sobre WhatsApp Calling (atualizada em 2026-06-11): o número precisa estar "active and able to receive calls or SMS". Ligação iniciada pela empresa "Not available for business numbers in: USA, Canada, Egypt, Vietnam, Nigeria", ou seja, um remetente +1 perde o recurso de chamadas. — [team-telnyx/knowledge-base](https://github.com/team-telnyx/knowledge-base/blob/main/wiki/support-docs/whatsapp-business-platform--part-4.md)
- Vonage tem um artigo "Troubleshooting WhatsApp Phone Verification Issues: OTP Not Received" para Embedded Sign-up. Segundo o resumo de busca, ele exige que o número não esteja no WhatsApp e recomenda esperar pelo menos 10 minutos entre tentativas para não travar a verificação. A página deu 403, então o conteúdo não foi verificado diretamente. — [Vonage API Support](https://api.support.vonage.com/hc/en-us/articles/26794284522652-Troubleshooting-WhatsApp-Phone-Verification-Issues-OTP-Not-Received)

**Erros da Meta [DOC / BLOG]**
- 133010 = número não registrado; 133006 = precisa reverificar; 133015 = número apagado há pouco, esperar ~5 min; 133016 = tentativas demais de registro/desregistro; 136025 = erro no código. — [Meta, Error codes](https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes); detalhes em [Conferbot (ago/2026)](https://www.conferbot.com/blog/whatsapp-number-registration-failed) [BLOG]
- Conferbot (ago/2026) [BLOG]: 0800/premium são "hit and miss" ("many cannot receive SMS and some reject international calls"). Números de países que a Meta não atende "are rejected outright". Números banidos no WhatsApp "generally cannot be registered on the API either". Pedidos repetidos sem código novo indicam limite por número ("several hours"). Nada disso tem código de erro nem fonte específica da Meta. — [Conferbot](https://www.conferbot.com/blog/whatsapp-number-registration-failed)

**Relatos de praticantes [RELATO]**
- Meta Developer Community: número de produção novo falha no `register` com "Registration failed. Please try again." O erro real era **1675030** "A server error field_exception occured", com `is_transient: false` e `allow_user_retry: false`, idêntico em toda tentativa. O autor descartou System User, pagamento, verificação da empresa, PIN e perfil. Sem resposta da Meta, e o botão de bug report ficou bloqueado. Post de ~jun/2026, com "bump" em 21/09. Provedor e tipo de número não informados. — [Meta Community thread 28206417025633969](https://developers.facebook.com/community/threads/28206417025633969/)
- Outros threads da comunidade Meta, só pelo título e resumo: "1 hour wait loop to verify, No number registered with API"; "Cloud API register fails … even after disabling two-step verification and recreating the number"; "Can't re-register a whatsapp number on whatsapp cloud api" (número Twilio apagado que continuou "connected to a business account"). Não abri o conteúdo. — [thread 1305100534534394](https://developers.facebook.com/community/threads/1305100534534394/), [thread 1355318083056353](https://developers.facebook.com/community/threads/1355318083056353/), [thread 1082215616885953](https://developers.secure.facebook.com/community/threads/1082215616885953)
- FusionSync (blog do fundador, 27/05/2026) [BLOG, possivelmente não de primeira mão]: número Twilio em que o OTP por SMS nunca apareceu nos logs (o autor atribui a filtro A2P da operadora, sem dados). Erros citados: "You have requested too many verification codes", HTTP 429 no `request_code` e "Verification temporarily unavailable". O que resolveu foi o OTP por "Phone Call" atendido no Twilio Dev Phone. Diz que "for any virtual or VoIP number, voice is the only reliable channel". — [FusionSync](https://www.fusionsync.ai/posts/twilio-whatsapp-otp-not-received-voice-verification-fix)
- Fórum da 3CX: thread "whatsapp integration unable to verify number through 3cx" (título apenas). — [3CX community](https://www.3cx.com/community/threads/whatsapp-integration-unable-to-verify-number-through-3cx.120622/)

**Afirmações conflitantes [BLOG]**
- VerifyPulse diz que o WhatsApp compara números com faixas conhecidas de VoIP/virtual e filtra antes de mandar o código. Sem evidência. — [VerifyPulse](https://verifypulse.com/blog/whatsapp-not-sending-verification-code)
- Um blog diz que blocos de números virtuais são "flag-banned immediately upon registration". Outro diz que a Meta "does not publish a ban on virtual or VoIP numbers as a category" e que falha só o número que não recebe a ligação/SMS internacional. — [getkanal](https://getkanal.com/blog/free-whatsapp-business-number) vs. [walinkapi](https://walinkapi.com/blog/which-phone-number-should-you-choose-for-the-whatsapp-api). A doc da Meta apoia o segundo: VoIP é "Standard" por voz.
- CloudTalk: os números dela "usually fail or get deregistered after a few days" no WhatsApp. Isso vale para os **apps** (consumer/Business App), não para a Cloud API. — [CloudTalk Help](https://help.cloudtalk.io/en/articles/8957786-using-cloudtalk-numbers-externally-in-whatsapp-and-whatsapp-business-mobile-apps)

### Inferences
- Para um estoque de números virtuais, o fluxo mais robusto, coerente com a tabela da Meta, é pedir o OTP com `code_method=VOICE` e ter uma forma de capturar a ligação (atendimento, gravação ou transcrição no provedor). SMS para VoIP é "Not Recommended" e é onde se concentram os relatos de falha.
- Muitos blogs que dizem "VoIP não funciona" falam dos **apps** do WhatsApp, cuja regra é diferente da Cloud API. Não dá para transpor esses relatos para a API.
- Número reciclado de CPaaS que chega "já no WhatsApp" é um modo de falha **documentado** (Twilio Support, FAQ do WhatsApp). O estoque precisa de um passo de checagem e liberação antes de vender ou atribuir um número.
- Retry agressivo leva a 133016 / 429 / "too many codes", com espera de minutos a horas. O backoff entre pedidos de código deve ser de ≥10 min, segundo Vonage via busca.

### Gaps
- **Nenhuma taxa de aceitação por provedor**, nem contagem de casos, em fonte alguma. Não achei relatos específicos de **Plivo, DIDWW ou Zadarma** na Cloud API (a doc da Zadarma não cita WhatsApp).
- Não achei threads do Reddit (r/WhatsappBusinessAPI, r/twilio) nem do Stack Overflow pela busca. Os resultados vinham só de blogs.
- A mensagem literal "phone number not eligible" e o código 136024 não apareceram em fonte confiável.
- Não consegui ler o artigo da Vonage (403) nem o conteúdo completo dos threads da comunidade Meta além do 28206417025633969.

## 2. O WhatsApp trata números de certos países ou tipos de linha como de maior risco? Números reciclados chegam "já no WhatsApp"?

### Takeaway
Tipo de linha: documentado (a Meta classifica a probabilidade de entrega do OTP por tipo de linha, não o "risco"). País: não há documento oficial dizendo que números de certos países são de maior risco para **registro**, mas há diferenças de **recurso** por país (chamadas iniciadas pela empresa indisponíveis para +1 e outros). Reciclagem: documentada pela Twilio e pelo próprio WhatsApp.

### Cited Findings
- A tabela oficial classifica a entrega do OTP por tipo de linha (Standard / Not Recommended / Not supported). Pager não é suportado. Não cita "risco" nem banimento por tipo. — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers.md)
- WhatsApp FAQ [DOC]: "it's common for phone numbers to be recycled by mobile providers, it's possible that the previous owner of your current phone number used WhatsApp." — [WhatsApp Help, About seeing your phone number already in WhatsApp](https://whatsapp.com/faq/en/general/24068052) (via resumo de busca)
- Twilio Support [DOC]: número Twilio liberado por uma conta anterior e ainda ligado ao app do WhatsApp gera erro no Self Sign-Up; é preciso apagar a conta antes. — [Twilio Support](https://support.twilio.com/hc/en-us/articles/10665149551515-Twilio-Number-Already-Registered-With-a-WhatsApp-Account)
- Chamadas iniciadas pela empresa "Not available for business numbers in: USA, Canada, Egypt, Vietnam, Nigeria" (pelo DDI do número remetente). — [team-telnyx/knowledge-base, 2026-06-11](https://github.com/team-telnyx/knowledge-base/blob/main/wiki/support-docs/whatsapp-business-platform--part-4.md)
- Wati (13/11/2026) [BLOG]: "Nem todo número virtual funciona com o WhatsApp"; "alguns números virtuais não aceitam chamadas ou todos os serviços de código de verificação (OTP)"; alguns países restringem o registro de VoIP. — [Wati pt-BR](https://www.wati.io/pt-br/blog/virtual-number-for-whatsapp-business-setup/)
- Afirmações sem fonte: banimento ou restrição logo após o registro seria disparado pelo risco da conta Meta Business, do cartão ou do IP, e não pelo número. — [walinkapi](https://walinkapi.com/blog/which-phone-number-should-you-choose-for-the-whatsapp-api) [BLOG]. Outro blog diz que "since 2024 WhatsApp has blocked activation of all US hosted VoIP numbers", o que **não** confirmei na doc da Meta e que é contrariado pela tabela oficial (VoIP = Standard por voz). — citado em resumo de busca sobre [Infobip guide 2025](https://cdn-web.infobip.com/uploads/markdown-exports/www.infobip.com/blog/whatsapp-business-number.md)

### Inferences
- O risco de banimento na Cloud API parece vir mais da qualidade e do comportamento de envio (denúncias, bloqueios) e do risco da conta e do portfólio do que do número ser virtual. Mas é inferência, porque não achei evidência direta comparando banimento de número virtual com móvel na API.
- Um número de CPaaS barato e muito reciclado tende a chegar com histórico, seja conta antiga ou até banimento. A doc da Meta diz que número banido precisa de apelação, então um número reciclado banido vira custo perdido.

### Gaps
- Nenhum dado público sobre a Meta pontuar risco por **prefixo de país** do remetente na API. Nenhum dado sobre a taxa de números reciclados que chegam "já no WhatsApp" por provedor.
- Nenhum relato verificável de banimento na Cloud API atribuído só ao número ser virtual.

## 3. Um DDI estrangeiro (+1, +44) reduz leitura/resposta ou confiança de destinatários brasileiros, ou aumenta denúncias de spam?

### Takeaway
Não achei **nenhum estudo ou dado de BSP** medindo leitura, resposta ou denúncia por DDI do remetente. Há, porém, evidência indireta forte: golpes com DDI estrangeiro (+1 inclusive) são muito noticiados no Brasil, e o WhatsApp começou (jun/2026) a mostrar uma tela de alerta com o **DDI do número** antes de abrir conversa com desconhecidos, com botões de bloquear e denunciar.

### Cited Findings
- WhatsApp está implantando (cobertura de jun/2026) uma tela antes de abrir chat com número desconhecido que mostra "the phone number's country code", se está nos contatos e grupos em comum, com opções de bloquear e denunciar sem abrir. Os gatilhos exatos não foram publicados; uma reportagem sugere que número de outro país é um deles. — [Help Net Security, 2026-06-25](https://www.helpnetsecurity.com/2026/06/25/whatsapp-chats-warning-screen-android-ios/); [The Star (Quênia), 2026-06-26](https://www.the-star.co.ke/news/2026-06-26-whatsapp-rolls-out-feature-to-help-users-spot-scammers); [WABetaInfo](https://wabetainfo.com/whatsapp-now-pauses-before-you-message-unknown-numbers/)
- Não confirmei se essa tela se aplica a **contas comerciais oficiais** (Cloud API) nem se o nome verificado ou o selo a suprime.
- Imprensa brasileira: golpes com números internacionais (inclusive +1) são alerta recorrente. Exemplos: "Alerta de golpes no WhatsApp: números internacionais enganam com promessas falsas" (Mix Vale, 30/07/2025; não consegui abrir, 403); capixabas recebendo ligações do Paquistão e da Etiópia em golpe de chamada de vídeo. — [Mix Vale](https://www.mixvale.com.br/2025/07/30/alerta-de-golpes-no-whatsapp-numeros-internacionais-enganam-com-promessas-falsas/); [A Gazeta](https://www.agazeta.com.br/es/policia/golpe-da-chamada-de-video-capixabas-recebem-ligacoes-de-paquistao-e-etiopia-1123)
- Conteúdo de segurança diz que "um grande número de golpes no WhatsApp é feito através de números com o código de área internacional +1". — [Avast pt-BR](https://www.avast.com/pt-br/c-identify-whatsapp-scams) (afirmação qualitativa, sem número)
- Golpe da "Alfândega" com número que tem selo de verificação e DDI estrangeiro. O selo não desfaz a desconfiança e é explorado. — [Seu Crédito Digital](https://seucreditodigital.com.br/golpe-alfandega-whatsapp-consumidores/)
- Caso judicial: juiz eleitoral do PR mandou o WhatsApp identificar usuário no exterior por disparos em massa. — [Convergência Digital](https://convergenciadigital.com.br/internet/justia-ordena-whatsapp-a-identificar-usurio-no-exterior-por-disparos-em-massa-no-brasil/)

### Inferences
- Para destinatários brasileiros, um remetente +1/+44 sem relação prévia junta dois sinais negativos: o alerta nativo com DDI estrangeiro e o padrão de golpe que o público conhece. É razoável esperar mais bloqueios e denúncias, que derrubam a quality rating e os limites na Cloud API. Isso é **inferência**, sem medição publicada.
- Um número +55 com DDD do cliente e nome de exibição aprovado é a opção coerente com a regra do projeto (D-13: ativos do cliente, um número por cliente/WABA).

### Gaps
- Nenhum estudo, pesquisa de consumidor ou dado de BSP (Blip, Zenvia, Gupshup, 360dialog, Wati) quantificando o efeito do DDI do remetente em leitura, resposta ou denúncia no Brasil.

## 4. O que BSPs/Tech Providers no Brasil recomendam: número do próprio cliente ou número virtual?

### Takeaway
As fontes brasileiras e de BSP convergem: número **dedicado, do próprio cliente, brasileiro (fixo ou móvel)**, fora de qualquer app WhatsApp, ou o número atual via **coexistência**. Para agências, um número por cliente, nunca compartilhado. Número virtual aparece como possível, mas com ressalvas, e os virtuais gratuitos são desaconselhados. Não achei orientação específica publicada por Blip, Zenvia ou Take.

### Cited Findings
- Wati (agências): registrar cada cliente com o próprio número e não usar o mesmo número para dois clientes, para não misturar histórico e reputação. — [Wati, implementar API numa agência com vários clientes](https://www.wati.io/geo-portugal-pt/como-implementar-a-api-do-whatsapp-numa-agencia-com-varios-cli) (via resumo de busca)
- Wati pt-BR (13/11/2026): o número virtual precisa "receber SMS ou ligações para passar pela verificação". Trocar depois exige conta nova e reverificação, então é melhor escolher certo desde o início. No Brasil, os provedores permitem escolher o DDD. — [Wati pt-BR](https://www.wati.io/pt-br/blog/virtual-number-for-whatsapp-business-setup/)
- Chatsac: a API oficial exige número próprio e parceiro oficial; números virtuais gratuitos costumam ser recusados ou causar falhas e bloqueios em operação maior. — [Chatsac](https://chatsac.com/blog/numero-virtual-para-whatsapp-business-gratis/) [BLOG]
- Guias brasileiros de 2026: o número deve ser dedicado e sem WhatsApp ativo, ou ser o número atual em coexistência. Exigem "número brasileiro (fixo ou celular)" e CNPJ (MEI inclusive); a verificação da empresa é necessária para passar do limite de 250 contatos/dia. — [startmessaging](https://startmessaging.com/br/blog/como-configurar-api-whatsapp-business-brasil); [apioficial.com.br](https://apioficial.com.br/blog/whatsapp-business-api-brasil); [tolky](https://tolky.to/blog/como-conseguir-api-oficial-whatsapp-business) [BLOG]
- respond.io diz que a Meta oferece número virtual gratuito para configurar a API. Isso provavelmente confunde com o **número de teste** do app de desenvolvedor, que não serve para produção. Não confirmado. — [respond.io pt](https://respond.io/pt/blog/how-to-get-whatsapp-api)

### Inferences
- A recomendação de mercado bate com as regras do projeto: o número pertence ao cliente, um por WABA, e não há rodízio. Um estoque de números virtuais faz sentido como **fallback** para cliente sem linha própria, de preferência +55 com DDD local e verificação por voz.

### Gaps
- Não achei página oficial de Blip/Take, Zenvia, Gupshup ou 360dialog com requisitos de número (incluindo 0800) para o Brasil. Seria preciso consultar a central de ajuda de cada um diretamente.
