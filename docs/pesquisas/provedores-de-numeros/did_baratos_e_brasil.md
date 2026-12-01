# Budget DID wholesalers and Brazilian options for WhatsApp Cloud API numbers

Research date: 2026-12-01. Prices are as shown on the cited pages at that date (USD unless stated). Many provider pages hide per-country prices behind a portal or downloadable list; where a price could not be read, it is listed under Gaps rather than guessed. Search-engine summaries were used for some items; those are flagged "(via search snippet)" and should be re-checked before use.

## What Meta accepts as a WhatsApp business number, and does verification work on DIDs/VoIP?

### Takeaway
Meta's official rule is that the number must be owned by you, have a country and area code, and be able to receive a voice call or SMS. VoIP and fixed-line numbers are officially "Standard" for **voice OTP** but "Not Recommended" for SMS OTP. So a cheap voice-only DID can work if the inbound call is answered, recorded or forwarded somewhere you can hear the code. SMS on VoIP DIDs is unreliable. Recycled "temporary SMS" numbers fail the ownership requirement.

### Cited Findings
- Meta eligibility, quoted: numbers must "be owned by you", "have a country and area code (short codes are not supported)", "be able to receive voice calls or SMS", and "have scaled capabilities" — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers/)
- Meta's OTP table by number type (same page):
  - Mobile ("recommended"): SMS Standard, Voice Standard.
  - Fixed line (landline): SMS Not Recommended, Voice Standard.
  - VoIP ("Internet telephony, not tied to physical line"): SMS Not Recommended, Voice Standard.
  - Freephone/toll-free: SMS Not Recommended, Voice Standard.
  - Inbound only: SMS Not Recommended, Voice Standard.
  - Personal number: Not Recommended for both.
  - Shared cost: Not Recommended for both.
  - M2M/IoT: Not Recommended for both.
  - Pager: Not supported.
  — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers/)
- IVR numbers: "A WhatsApp registration call cannot navigate an IVR." Numbers behind an IVR "can be registered, but must be able to accept calls from international numbers" — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers/)
- Number limits: "New business portfolios are initially capped at two registered business phone numbers." The cap rises to 20 once the business is verified or reaches a 2,000 messaging limit — [Meta, Business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers/)
- **Pre-verified numbers, relevant to a Tech Provider:**
  - Who can use it: "Your business must be an approved Solution Partner or Tech Provider."
  - Flow: add numbers to the portfolio pool with `POST /<BUSINESS_PORTFOLIO_ID>/add_phone_numbers`, then `request_code` (SMS or voice), then `verify_code`. The verification lasts 90 days.
  - Deadlines: a number not verified within 30 days is removed. A verified number nobody claims within 90 days expires. After a claim, registration must happen within 90 days of the last verification.
  - Clients then claim the number in Embedded Signup without an OTP.
  - The page does not say that Meta sells numbers; the partner supplies them.
  - Embedded Signup v2/v3 were scheduled for deprecation on 2026-10-15 (use v4).
  — [Meta, Pre-verified phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/pre-verified-numbers/)
- Vonage support (secondary, vendor): its numbers need call forwarding configured to receive WhatsApp OTP calls. It reports OTP calls cut short by jitter or VoIP truncation — [Vonage API Support](https://api.support.vonage.com/hc/en-us/articles/26794284522652-Troubleshooting-WhatsApp-Phone-Verification-Issues-OTP-Not-Received) (via search snippet)
- Telnyx dev docs (secondary): Meta may not deliver SMS codes to VoIP/DID ranges, and the suggested fix is to retry with a voice call — [Telnyx messaging-whatsapp llms](https://developers.telnyx.com/docs/development/llms/messaging-whatsapp-llms-full-txt) (via search snippet)
- Anecdotal and unverified: a DEV Community post reports "Unsupported phone number" errors for Twilio, Vonage, Google Voice and Bandwidth numbers, and an IndieHackers post claims Meta blocks VoIP ranges. These are not official, and they conflict with Meta's own table marking VoIP voice OTP as "Standard" — [DEV Community](https://dev.to/fathin_dosunmu/fix-whatsapp-unsupported-phone-numbers-such-as-voip-for-ai-agents-3k6f); [IndieHackers](https://www.indiehackers.com/product/legitsms)

### Inferences
- For a Tech Provider, the most practical pattern is:
  1. Buy a DID with an API.
  2. Point its inbound voice to a SIP endpoint or recording (or use a provider that offers voicemail-to-email/webhook).
  3. Call `request_code` with `code_method=VOICE` and transcribe or record the call.
  4. Run pre-verification, so the client claims the number in Embedded Signup.
- Voice OTP capture means the DID must ring a SIP trunk or a provider app that can answer and record. A "voice-only" DID is enough; SMS capability is a nice-to-have.
- Temporary/activation SMS services (sms-activate, 5sim, etc.) are unsuitable:
  - Their numbers are shared or recycled, which breaks the "owned by you" requirement.
  - The number can be reassigned after the rental ends. The new holder could re-verify it or receive codes, which means losing the WABA number and a risk of hijack.
  - Re-verification needs (pre-verified numbers re-verify every 90 days; re-registration after migration) require long-term control of the number.
  - This is an inference from Meta's ownership rule and the re-verification mechanics. No dedicated Meta statement on these services was found.
- **Project rule:** CLAUDE.md D-13 says the Meta assets belong to the clients. A number bought by the platform and handed over via pre-verification remains contractually the platform's DID unless it is ported or transferred. This needs a clear contract term with the client.

### Gaps
- No official Meta statement found that lists blocked VoIP ranges or providers. Real-world success with specific DIDs (DIDWW, Zadarma, etc.) is not documented by Meta; only anecdotes exist.
- The pre-verified numbers page does not list supported countries or any cost.

## Budget DID providers with API (DIDWW, DIDLogic, Voip.ms, Zadarma, Commpeak, Callcentric, others)

### Takeaway
Wholesale DIDs cost roughly US$1–6/month plus a setup fee, but Brazil numbers usually come with document (KYC) requirements. Exact per-country prices for DIDWW, DIDLogic and Commpeak are behind price lists or portals and could not be read. Voip.ms is cheap but US/Canada-centric.

### Cited Findings
- **DIDWW**
  - Pricing model: prepaid in USD, with a one-time setup fee (NRC) plus a monthly recurring charge (MRC) per number. Local, national and mobile numbers have NRC + MRC. Inbound SMS, P2P and A2P are pay-per-message, charged per fragment. Number porting is free in 41 countries. The page gives no concrete per-country prices and points to the downloadable price list — [DIDWW pricing doc](https://doc.didww.com/billing/billing-and-prices/didww-pricing.html); [DIDWW pricelist](https://didww.com/pricelist)
  - API: API v3 orders numbers via `POST /v3/orders` with `did_order_items` (2026-04-16 API version) — [DIDWW Create Order](https://doc.didww.com/api3/2026-04-16/inventory-resources/order/create-order.html)
  - Inbound SMS is delivered via "SMS trunks" assigned per DID. Types include HTTP IN (webhook; SMS data in the HTTP body), SMS-to-email and SMPP — [DIDWW SMS trunks](https://doc.didww.com/sms/sms-trunks/index.html); [HTTP specification](https://doc.didww.com/sms/sms-trunks/technical-data/http-specification.html)
  - Generic resource callbacks: a `callback_url` can be set via the REST API — [DIDWW callbacks](https://doc.didww.com/api3/2022-05-10/callbacks-details.html)
  - The documented guide for assigning an SMS trunk uses the User Panel; no API endpoint for that step was confirmed — [DIDWW assign SMS trunk](https://doc.didww.com/phone-numbers/my-numbers/how-to-guides/assign-sms-trunk.html)
- **Zadarma (Brazil mobile +55 119)**
  - Price: setup US$14, then **US$6/month** (US$9 shown struck through), "including taxes".
  - SMS: reception is "Free", but can only be activated on numbers bought for a minimum of 3 months.
  - Activation takes 1–5 working days, and the number is assigned randomly.
  - Documents: passport/ID (both sides) plus a current address in Brazil.
  — [Zadarma Brazil mobile](https://zadarma.com/en/tariffs/numbers/brazil/mobile/)
- **DIDLogic (Brazil)**
  - Number types: Local (code 11), National, Mobile and Toll-free, all "From $2" per month. Setup fee and SMS support are not stated on the page.
  - Incoming calls cost "From $0.01".
  - Documents: "Some markets require documents"; orders needing local documents or address verification "may take up to 48 hours".
  - The site advertises APIs and webhooks but does not confirm Brazil numbers are orderable via API.
  — [DIDLogic Brazil](https://didlogic.com/virtual-phone-numbers/brazil/)
  - DIDLogic SMS: inbound SMS is a fixed monthly rate per SMS-enabled DID; outbound is billed per destination network — [DIDLogic SMS rates](https://didlogic.com/pricing/wholesale-international-voice/sms-rates/) (via search snippet)
- **Voip.ms**
  - DIDs: US/Canada local DID **US$1.10/month** per its wiki. A third-party review quotes US$0.85/month plus setup, which may be outdated (conflict) — [VoIP.ms wiki Service Cost](https://wiki.voip.ms/article/Service_Cost); [Prospeo review](https://prospeo.io/s/voipms-pricing-reviews-pros-and-cons) (secondary)
  - SMS: from US$0.0075/SMS, with webhook/API support — [VoIP.ms messaging](https://voip.ms/products/messaging-suite); [VoIP.ms SMS wiki](https://wiki.voip.ms/article/SMS)
  - Limits: API sending is capped at 100 SMS/day, and accounts showing marketing or bulk patterns may be restricted. US 10DLC registration is required for business SMS — [VoIP.ms SMS wiki](https://wiki.voip.ms/article/SMS) (via search snippet)
- **FlyNumber (Brazil)**
  - São Paulo local number "Only $3.95 per month", with incoming calls included in the monthly rate — [FlyNumber São Paulo](https://www.flynumber.com/cities/brazil/sao_paulo/) (via search snippet)
  - São Paulo mobile "Only $11.95 per month" — [FlyNumber São Paulo mobile](https://www.flynumber.com/cities/brazil/sao_paulo_mobile) (via search snippet)
- **Sonetel:** Brazil numbers from about US$4.09/month, but "SMS is not supported on virtual phone numbers from Brazil" — [Sonetel Brazil](https://sonetel.com/en/help/help-topics/telephony/countries-supported/brazil-phone-number/) (via search snippet)
- **SIPTRUNK.com (US):** Standard DID US$1/month, Enhanced DID US$2.50/month, Toll-Free DID US$2.95/month — [siptrunk.com](https://www.siptrunk.com/?p=2365) (via search snippet)
- **Flowroute (US):** long-code SMS US$0.004/message on one page and US$0.0095 on another (conflicting pages) — [Flowroute pricing](https://flowroute.com/pricing); [Flowroute pricing details](https://flowroute.com/pricing-details/)
- **Commpeak:** has a Brazil DID coverage page, but prices were not retrieved — [Commpeak Brazil coverage](https://www.commpeak.com/services/virtual-numbers-dids/coverage/brazil)

### Inferences
- Cheapest viable routes found:
  - A US/Canada DID (about US$1–1.10/month at Voip.ms) or a Brazil local DID (about US$2–4/month at DIDLogic or FlyNumber).
  - In both cases, receive the WhatsApp voice OTP through SIP/voicemail.
- Zadarma Brazil mobile (US$14 setup + US$6/month, SMS free with a 3-month minimum) is the cheapest **Brazil mobile with SMS** that has a confirmed price.
- DIDWW is the most "API-complete" option found: order API, SMS trunk webhooks and resource callbacks. Its prices have to be pulled from the price list or portal.
- Voip.ms rules (anti-bulk, 100/day API) don't matter for WhatsApp, because only the OTP is received there. The rest of the traffic goes through Meta.

### Gaps
- DIDWW Brazil setup/monthly prices, and whether DIDWW Brazil numbers are SMS-enabled: not readable (the price list is a download). The April 2023 Scribd copy is outdated.
- DIDLogic Brazil setup fee and SMS capability per type: not stated.
- Callcentric: no pricing found in searches.
- Commpeak: Brazil prices not retrieved.
- Zadarma API for ordering numbers: not verified in this research.
- No provider-published data on WhatsApp OTP success rates.

## Brazil: can a company buy Brazilian virtual numbers (fixo/DDD or 9-digit mobile) via API? Anatel rules and documentation

### Takeaway
Yes, through international wholesalers (Telnyx, DIDWW, DIDLogic, Zadarma, FlyNumber) and Brazilian VoIP operators (Nvoip). Brazilian numbers require KYC. For businesses, international providers typically ask for a CNPJ card plus a Brazilian address with recent proof. Numbering resources are held by licensed operators (STFC/SMP/SME, and SCM since the 2022 regulation), not by end-user companies. The company is a subscriber of an operator. It cannot hold numbers directly unless it becomes a licensed operator.

### Cited Findings
- **Telnyx Brazil requirements** (a useful proxy for what wholesalers ask):
  - Business, Local/Mobile: authorized representative's name, company name, contact phone, **Cartão CNPJ**, and a Brazilian address with "Proof of address (dated within 3 months)".
  - Individual, Local/Mobile: name, phone, CPF, and passport/ID.
  - Toll-free/National (3003/4004): adds CNPJ, Power of Attorney and a Company Registration Certificate.
  - Review can take up to 3 business days.
  — [Telnyx Brazil DID requirements](https://support.telnyx.com/en/articles/5464041-brazil-did-requirements)
- **Twilio Brazil:** requires a Brazilian CNPJ for business registrants and proof of a Brazilian address. Brazil Local numbers are not available to individuals — [Twilio Brazil regulatory](https://www.twilio.com/en-us/guidelines/br/regulatory) (via search snippet)
- **Anatel regulation:**
  - Resolution 749/2022 approved the new Regulamento de Numeração. It added numbering plans for SCM. Before that, public numbering was allocated only to STFC, SMP and SME — [Mattos Filho](https://www.mattosfilho.com.br/unico/regulamento-servicos-telecomunicacoes/); [Resolução 749/2022](https://www.legisweb.com.br/legislacao/?id=428952)
  - SCM uses the STFC plan, with a "6" prefixed — [Convergência Digital](https://convergenciadigital.com.br/?p=40096) (via search snippet)
  - Anatel postponed to **March 2027** the start of public numbering use among SCM (broadband) licensees — [Teletime 07/08/2025](https://teletime.com.br/07/08/2025/numeracao-publica-na-banda-larga-e-postergada-para-2027/)
- **Brazilian VoIP retail options:**
  - **Vono:** fixed virtual number reported at R$14/month, with 5 simultaneous calls and a choice of number. This is from a 2022 article and probably outdated; no Vono API was found — [Minha Operadora 2022](https://www.minhaoperadora.com.br/2022/04/vono-telecom-o-que-e-numero-virtual-e-como-adquirir-um.html)
  - **Nvoip:** catalog shows R$39.00 for some small-city DDD prefixes, while major DDDs (11, 21, 31, 41) are "On request". An API endpoint `https://api.nvoip.com.br/v2/list/dids` exists to list numbers. The official page returned 403 to the fetcher, so this is via search snippet — [Nvoip national number](https://www.nvoip.com.br/en/national-number/); [Nvoip virtual numbers](https://www.nvoip.com.br/?p=25237)
- **CloudTalk** (secondary, a business phone app): +55 numbers from US$6/month; a mobile number for WhatsApp needs a Brazilian company registration — [CloudTalk Brazil](https://www.cloudtalk.io/pt-br/numero-virtual-brasil/) (via search snippet)

### Inferences
- A Brazilian company with a CNPJ and address meets the KYC for Brazilian DIDs at international wholesalers. For mobile (9-digit) numbers, Zadarma, FlyNumber and Telnyx are confirmed sellers. Fixed DDD numbers are widely available and cheaper.
- Fixed DDD numbers are fine for WhatsApp, because Meta rates fixed-line voice OTP as "Standard".
- A real Brazilian mobile SIM (corporate plan from Vivo/Claro/TIM) remains the most robust option for SMS OTP. It is not API-provisionable.
- eSIM/M2M: Meta lists M2M/IoT numbers as "Not Recommended" for both SMS and voice OTP, so M2M SIMs are a poor fit — [Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers/)

### Gaps
- No primary Anatel text was read confirming end-user KYC obligations for VoIP numbers. The consolidated Resolution 749/2022 text was not reviewed.
- Directcall, Flux and Total Voice/Zenvia Voice: no current price or API data found in this research.
- Current Vono prices: not verified.

## Brazilian BSPs / CPaaS that provide numbers for WhatsApp onboarding, and prices

### Takeaway
No Brazilian BSP publishes a per-number price for supplying a WhatsApp number. Zenvia, Infobip and Sinch sell numbers or WhatsApp "under consultation" (quote-based). BSP monthly fees reported in secondary sources range widely.

### Cited Findings
- **Sinch:** virtual number destinations and prices are visible only in the customer portal after an SMS account is set up. WhatsApp pricing is per conversation and region, quote-based — [Sinch números telefônicos](https://sinch.com/pt/numeros-telefonicos/) (via search snippet)
- **Zenvia:** the official page shows no prices. A MobileTime article says packages start at R$800/month, date unclear and possibly outdated — [Zenvia WhatsApp](https://zenvia.com/whatsapp/); [MobileTime](https://www.mobiletime.com.br/?p=588701) (via search snippet)
- **Infobip:** only a generic blog about virtual numbers; no prices — [Infobip blog](https://www.infobip.com/pt/blog/o-que-e-numero-virtual)
- **BSP monthly fees (secondary, vendor blogs):**
  - Socialhub: R$97–997/month — [Socialhub](https://www.socialhub.pro/blog/api-oficial-whatsapp-preco-2026/)
  - Respond.io: subscriptions US$50–500 — [respond.io](https://respond.io/pt/blog/whatsapp-business-account-price)
  - SleekFlow: US$15 per phone number per month — [respond.io](https://respond.io/pt/blog/whatsapp-business-account-price) (via search snippet)
- **Telnyx** (covered elsewhere): sells Brazilian DDD virtual numbers, and its WhatsApp product charges US$0.0035/message plus Meta fees — [Telnyx WhatsApp API pt-br](https://telnyx.com/pt-br/products/whatsapp-business-api) (via search snippet)

### Inferences
- For an internal platform that is itself a Tech Provider, BSP bundles are expensive compared with a wholesale DID (US$2–6/month) plus own pre-verification. BSPs make sense only if the client wants a full service.
- **Possible conflict with D-13:** "BSP-provided numbers" could tie the number to that BSP's account.

### Gaps
- No public per-number price from Zenvia, Infobip, Sinch or Gupshup for providing a WhatsApp-ready number.
- Gupshup was not researched (budget).
- Respond.io and Socialhub figures are vendor marketing and may predate the 2025–2026 Meta pricing changes.
