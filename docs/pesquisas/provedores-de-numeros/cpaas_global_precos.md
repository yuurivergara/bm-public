# Global CPaaS providers: virtual numbers via API for WhatsApp Cloud API registration (prices seen 2026-12-01)

All prices are in USD unless marked EUR. Date seen: 2026-12-01. "n/v" means not visible or not verified.

## Summary table (monthly price per number; setup fee where published)

| Provider | US local | US toll-free | UK mobile | UK local | Brazil | Canada local | Portugal | Netherlands | Poland | Setup fee |
|---|---|---|---|---|---|---|---|---|---|---|
| Twilio | $1.15 | $2.15 | $2.50 | $3.50 (TF $2.70) | Local $4.25 (no mobile/TF listed on pricing page) | $1.15 (TF $2.15) | **Mobile $135.00** | Mobile $7.70 | Local $2.90 | None mentioned on pricing pages |
| Telnyx | from $1.00 (+$0.10 for SMS/MMS) | from $1.00 (+$0.10 SMS) | n/v | n/v | n/v | n/v | n/v | n/v | n/v | Only 800 TFN: $500 one-time + $40/mo after 12 months |
| Vonage (EUR, from the official pricing sheet) | SMS number €0.93, voice €1.81 (?) | €1.81 | SMS number €1.00 (type not stated) | voice €1.04, TF €2.07 | SMS €2.87; voice €3.21; voice TF €31.05 | SMS €0.72 | SMS **€13.66**; voice €0.83; TF €20.70 | SMS €4.55; voice €1.55; TF €25.88 | SMS €2.69; voice €2.28; TF €15.53 | "Setup fee may apply" (no amount) |
| Plivo | $0.50 | $1.00 | $0.90 | $0.85 (TF $1.00) | Local $5.00 (voice only), **Mobile $20.00 (voice+SMS)**, TF $30.00 | $0.75 (TF $1.00) | ⚠️ $0.50 / TF $1.00 (looks like a US template) | ⚠️ same | ⚠️ same | Not shown |
| Sinch | 10DLC $1.00/mo + $1.00 setup (SMS page); voice number $0.80/mo + $0.80 setup (example) | $2.00/mo | n/v | n/v | n/v | n/v | n/v | n/v | n/v | $0.80–$1.00 on the pages found |
| Bandwidth | $0.35–$1.00 (Vendr, a third-party estimate) | n/v | n/v | n/v | n/v | n/v | n/v | n/v | n/v | n/v |

## 1. Monthly price and setup fee by country and line type

### Takeaway
Twilio publishes clear per-country prices. Vonage publishes a full sheet in EUR. Plivo publishes per-country pages, but some look broken. Telnyx shows country prices only in a JavaScript widget, so they could not be read. Sinch and Bandwidth do not publish per-country number prices. For Brazil, the only SMS-capable mobile number with a published price is Plivo's at $20/month. Twilio lists only Brazilian local numbers at $4.25. Portugal is expensive on Twilio ($135/month for mobile).

### Cited Findings
**Twilio** (pages say "Pricing current as of October 2026")
- US: local (long code) $1.15/mo and toll-free $2.15/mo. Bring-your-own-number costs $0.50. Inbound SMS is $0.0083/msg for long code, toll-free and short code. Inbound carrier fees: AT&T $0.0035, T-Mobile $0.0025, US Cellular $0.0025. — [Twilio SMS pricing US](https://www.twilio.com/en-us/sms/pricing/us)
- US voice: local $1.15/mo with inbound calls at $0.0085/min; toll-free $2.15/mo with inbound at $0.0220/min. — [Twilio Voice pricing US](https://www.twilio.com/en-us/voice/pricing/us)
- UK: local $3.50/mo, mobile $2.50/mo, toll-free $2.70/mo. Inbound calls cost $0.0100/min on local and mobile, $0.0798/min on toll-free. No setup fee is mentioned. — [Twilio Voice pricing GB](https://www.twilio.com/en-us/voice/pricing/gb)
- Brazil: the only number type listed is "Local numbers" at $4.25/mo, with inbound at $0.0100/min. — [Twilio Voice pricing BR](https://www.twilio.com/en-us/voice/pricing/br)
- Canada: local $1.15/mo (inbound $0.0085/min), toll-free $2.15/mo (inbound $0.0220/min). — [Twilio Voice pricing CA](https://www.twilio.com/en-us/voice/pricing/ca)
- Portugal: mobile numbers $135.00/mo, inbound $0.0107/min. — [Twilio Voice pricing PT](https://www.twilio.com/en-us/voice/pricing/pt)
- Netherlands: mobile numbers $7.70/mo, inbound $0.0100/min. — [Twilio Voice pricing NL](https://www.twilio.com/en-us/voice/pricing/nl)
- Poland: local numbers $2.90/mo. — [Twilio Voice pricing PL](https://www.twilio.com/en-us/voice/pricing/pl)

**Telnyx**
- Local and toll-free numbers are "From $1 per month". SMS/MMS adds $0.10/mo per number. 800 TFN numbers cost $500 one-time (covering a 12-month term), then $40/mo. Automatic volume tiers: the next 200 numbers cost $0.79, the next 750 cost $0.50, the next 4k cost $0.39, and 5K+ cost $0.25/mo. Growth plan: $2,000/mo minimum for 15% off. Enterprise: $5,000/mo minimum. — [Telnyx numbers pricing (md)](https://telnyx.com/pricing/numbers.md)
- Telnyx's own comparison: "Twilio $1.15, Vonage $0.90 to $1.00, Telnyx $1.00 US local/mo (public rate cards, Aug 2026)". — [Telnyx numbers pricing](https://telnyx.com/pricing/numbers.md)
- The country pages (e.g. telnyx.com/pricing/numbers/br, /gb) return the same generic HTML for every country, and the prices load client-side. The "machine readable" endpoint `GET /v2/public/pricing?primitive=numbers` returned 404 on both api.telnyx.com and telnyx.com. — [Telnyx GB page](https://telnyx.com/pricing/numbers/gb)

**Vonage** (official sheet downloaded anonymously from `dashboard.nexmo.com/download_pricing`, which redirects to dashboard.vonage.com; **prices in EUR**; tabs: Outbound SMS, Outbound Voice, SMS Numbers, VOICE Numbers) — [Vonage pricing sheet](https://dashboard.nexmo.com/download_pricing), linked from [Vonage Voice API pricing](https://www.vonage.com/communications-apis/voice/pricing/) ("Take a look at our global pricing sheet (.xls)")
- "SMS Numbers" tab (EUR/month; inbound EUR/msg):

  | Country | €/mo | inbound |
  |---|---|---|
  | US | 0.93 (TF 1.81) | 0.0059 |
  | GB | 1.00 | 0.0059 |
  | BR | 2.87 | 0.0059 |
  | CA | 0.72 | 0.0057 |
  | PT | 13.66 | 0.0059 |
  | NL | 4.55 | 0.0059 |
  | PL | 2.69 | 0.00932 |

- "VOICE Numbers" tab (EUR/month, local / TF):

  | Country | €/mo local | €/mo TF |
  |---|---|---|
  | BR | 3.21 | 31.05 |
  | NL | 1.55 | 25.88 |
  | PL | 2.28 | 15.53 |
  | PT | 0.83 | 20.70 |
  | GB | 1.04 | 2.07 |
  | US | only one value: 1.81 (ambiguous) | |

- The sheet does not state the line type (mobile vs geographic). The vonage.com API pricing pages say "Setup fee may apply" without an amount. The Vonage Voice pricing and phone-numbers pages returned 403 to WebFetch.
- The Vonage UK consumer "Virtual Number" product (£2.99–£5.99/mo + £5.99 activation) is not the API product. — [Vonage UK virtual numbers](https://www.vonage.co.uk/home/virtual-numbers/)

**Plivo** (per-country pages; they redirect from /virtual-phone-numbers/pricing/xx to /phone-numbers/pricing/xx)
- US: local $0.50/mo (Voice, SMS, MMS, SIP), toll-free $1.00/mo (Voice, SMS, SIP). — [Plivo US](https://www.plivo.com/phone-numbers/pricing/us/)
- UK: local $0.85/mo (Voice, SIP; **no SMS**), mobile $0.90/mo (Voice, SMS, SIP), toll-free $1.00/mo. — [Plivo GB](https://www.plivo.com/phone-numbers/pricing/gb/)
- Brazil: local $5.00/mo (Voice, SIP Trunking; requires "Local address, Tax ID (CNPJ)"), **mobile $20.00/mo (Voice, SMS)** with no requirements listed, toll-free $30.00/mo (requires "National address, Tax ID (CNPJ)"). — [Plivo BR](https://www.plivo.com/virtual-phone-numbers/pricing/br/)
- Canada: local $0.75/mo, toll-free $1.00/mo. — [Plivo CA](https://www.plivo.com/phone-numbers/pricing/ca/)
- ⚠️ The Portugal, Netherlands and Poland pages show exactly the US layout: "Local $0.50, Toll-free $1.00, Short code", plus "Compliance: Not Needed". This looks like template or fallback data, so **treat it as unverified**. — [Plivo PT](https://www.plivo.com/phone-numbers/pricing/pt/), [NL](https://www.plivo.com/phone-numbers/pricing/nl/), [PL](https://www.plivo.com/phone-numbers/pricing/pl/)
- No setup fee or inbound per-unit price is shown on the number pages.

**Sinch**
- Virtual numbers are billed "per number, per month (typically, but can also be bi-monthly, quarterly or half-annually or annually) from account funds in your Sinch Build Dashboard". The price varies by country, type and capability. — [Sinch support](https://support.sinch.com/hc/en-us/articles/55068467192979)
- The voice pricing example shows a number at $0.80 monthly + $0.80 setup. — [Sinch Voice pricing](https://sinch.com/voice/pricing/)
- US SMS: 10DLC number $1.00/mo + $1.00 setup; toll-free $2.00/mo. — [Sinch SMS pricing](https://www.sinch.com/pricing/sms/)
- Sinch Engage (a different, SaaS product) charges $25/mo for TF and 10DLC. Do not mix it with the API prices. — [Sinch Engage pricing](https://sinch.com/engage/pricing/?country=uk)

**Bandwidth**
- The official pricing page returned 403. The only figure found is from a third party: "$0.35–$1.00 per number/month", with international rates negotiated per country. — [Vendr on Bandwidth](https://www.vendr.com/marketplace/bandwidth)

### Inferences
- For US/Canada, any provider costs about $0.50–$2.15/mo with no setup fee. These are the cheapest and least bureaucratic numbers.
- The UK mobile number is the cheapest SMS-capable mobile number in Europe: Twilio $2.50, Plivo $0.90, Vonage about €1.00.
- Portugal is a poor choice on Twilio ($135/mo) and expensive on Vonage SMS (€13.66). The Netherlands costs $7.70 (Twilio mobile) or €4.55 (Vonage SMS).
- Brazil: an SMS-capable mobile number is priced only by Plivo ($20/mo). Twilio sells local (fixed-line) numbers that receive voice, so the WhatsApp OTP would have to come by voice call.

### Gaps
- Telnyx per-country prices (UK, BR, PT, NL, PL, CA) were not visible: the content renders through JavaScript and the public API endpoint returned 404. A Telnyx portal account is needed.
- Bandwidth: no official per-country price found.
- Sinch: no per-country table; only the Build Dashboard has it.
- Vonage: the line type (mobile/geographic) is not stated in the sheet. The US voice row has only one value. Setup fee amounts are unknown. The EUR values may change by account currency.
- Twilio: Brazilian mobile and toll-free numbers do not appear on the pricing page, although the regulatory page lists them.

## 2. Inbound SMS / voice, delivered by webhook

### Takeaway
On every provider, capability depends on line type. In Brazil and the UK, local numbers are often voice-only, and mobile numbers carry SMS. WhatsApp accepts the OTP by SMS or voice call. A voice-only number needs call recording/transcription or a human to capture the code. Twilio documents exactly this voice path (a voicemail transcription Twimlet).

### Cited Findings
- Twilio's WhatsApp self sign-up: with an SMS-capable Twilio number, "The Twilio Console displays the verification code". With a voice-capable number, you "Configure the phone number to receive the OTP verification code through email" using the Voicemail Twimlet, which "transcribes incoming calls and sends the transcription to your email address", and "It might take up to 10 minutes". — [Twilio WhatsApp self sign-up](https://www.twilio.com/docs/whatsapp/self-sign-up)
- Twilio: numbers behind an IVR, or numbers "only available for outbound messages or calls", cannot receive the OTP. "Twilio doesn't support WhatsApp-provided numbers at this time." — [Twilio WhatsApp self sign-up](https://www.twilio.com/docs/whatsapp/self-sign-up)
- Plivo, by type:
  - UK: local = Voice/SIP only; mobile = Voice+SMS. — [Plivo GB](https://www.plivo.com/phone-numbers/pricing/gb/)
  - Brazil: local = Voice/SIP; mobile = Voice+SMS. — [Plivo BR](https://www.plivo.com/virtual-phone-numbers/pricing/br/)
  - US: local = Voice/SMS/MMS; toll-free = Voice/SMS. — [Plivo US](https://www.plivo.com/phone-numbers/pricing/us/)
- Telnyx: voice is included in the number, and SMS/MMS is an extra $0.10/mo. — [Telnyx numbers pricing](https://telnyx.com/pricing/numbers.md)
- Telnyx's WhatsApp docs say a number qualifies if it can receive the code. "If SMS fails, … retrying with phone call verification" is the common fix for virtual numbers. — [Telnyx WhatsApp docs index](https://developers.telnyx.com/docs/development/llms/messaging-whatsapp-llms-txt)
- Inbound prices:
  - Twilio US SMS: $0.0083/msg + carrier fee. — [Twilio SMS US](https://www.twilio.com/en-us/sms/pricing/us)
  - Twilio inbound voice: US $0.0085/min; UK/BR/NL $0.0100/min; PT $0.0107/min. — Twilio voice pages above
  - Vonage inbound SMS: €0.0059/msg in most target countries; PL €0.00932. — [Vonage sheet](https://dashboard.nexmo.com/download_pricing)
- Netherlands "Mobile numbers (M2M)" on Twilio are restricted to "automated use (A2P SMS, system notifications, and two-way machine messaging)" and "cannot be used for standard person-to-person voice". — [Twilio NL regulatory](https://www.twilio.com/en-us/guidelines/nl/regulatory)

### Inferences
- Webhook delivery of inbound SMS and calls is standard in all of these APIs. A voice OTP can be captured with recording + transcription: Twilio's documented Twimlet path, or our own TwiML/TeXML with `<Record>` + local transcription.
- Twilio's Dutch "mobile" numbers are M2M. Whether they receive WhatsApp's OTP SMS was not verified (⚠️ to be validated).

### Gaps
- No provider page explicitly confirms receiving SMS from short codes or alphanumeric senders, which is how WhatsApp sends OTPs in some countries. Not verified.
- Inbound SMS prices for Plivo, Telnyx and Sinch outside the US were not collected.

## 3. Regulatory / KYC by country and lead time

### Takeaway
US and Canada need no regulatory documents to buy a number, according to Plivo's US/CA compliance column. The UK needs identity documents, but mobile numbers accept an address anywhere in the world. **Brazil is the hardest: Twilio requires a CNPJ for businesses and a Brazilian address for every type, and does not sell local numbers to individuals.** Twilio approves bundles in "up to three business days", sometimes "several weeks".

### Cited Findings
- Twilio Brazil:
  - "Brazil Local numbers are not available to Individuals". Individuals can only get mobile numbers, with ID plus a Brazilian address.
  - Businesses can get all types with a CNPJ. Mobile requires a "business registered in Brazil".
  - Local numbers need proof of a Brazilian address ("A PO Box is not acceptable"). National, mobile and toll-free need an address that "Must be within Brazil".
  - Toll-free: Anatel limits each CNPJ to "a maximum of five Brazil Toll Free numbers".
  - Source: [Twilio BR regulatory](https://www.twilio.com/en-us/guidelines/br/regulatory)
- Plivo Brazil: local requires "Local address, Tax ID (CNPJ)". Toll-free requires "National address, Tax ID (CNPJ)". No requirement is listed for mobile ($20/mo). — [Plivo BR](https://www.plivo.com/virtual-phone-numbers/pricing/br/)
- Twilio UK: local/national numbers need ID plus a UK address with proof. Mobile/toll-free need ID, and the address "May be anywhere in the world". The contact number "cannot be a number which you've acquired from a CPaaS provider such as Twilio". — [Twilio GB regulatory](https://www.twilio.com/en-us/guidelines/gb/regulatory)
- Plivo UK: compliance shown as "Not Needed" for local and mobile. — [Plivo GB](https://www.plivo.com/phone-numbers/pricing/gb/)
- Twilio Netherlands:
  - Local numbers need an address in the prefix's region, plus a KvK excerpt for businesses.
  - National numbers need an address in the Netherlands.
  - Mobile (M2M) numbers need no documents, and the address can be anywhere in the world.
  - Source: [Twilio NL regulatory](https://www.twilio.com/en-us/guidelines/nl/regulatory)
- Plivo US/CA: compliance "Not Needed" for local and toll-free. — [Plivo US](https://www.plivo.com/phone-numbers/pricing/us/), [Plivo CA](https://www.plivo.com/phone-numbers/pricing/ca/)
- Twilio regulatory bundle review: "up to three business days", "in some regions it might take several weeks". Changing a number's mapping restarts the review. — [Twilio Regulatory Console guide](https://www.twilio.com/docs/phone-numbers/regulatory/getting-started/console-create-new-bundle)

### Inferences
- Under our model (D-13: the number belongs to the client), a Brazilian number via CPaaS requires the end client's CNPJ and Brazilian address in that client's bundle. That fits better than buying numbers in the platform's name.
- UK mobile and Dutch M2M are the European options with the least friction: a worldwide address is accepted.

### Gaps
- Regulatory requirements for Portugal and Poland (Twilio and others) were not collected.
- Requirements and lead times for Telnyx, Vonage, Sinch and Bandwidth per country were not verified.

## 4. Purchase and release via API; commitments and billing

### Takeaway
All of them are self-service with monthly billing, except the special Telnyx 800 TFN (12-month commitment). Telnyx states "Card on file, provisioned by API". Sinch bills from prepaid balance. Twilio offers a Pricing API that returns per-country `base_price`.

### Cited Findings
- Telnyx: "Live in five minutes. No sales gate in front of the API." and "Card on file, provisioned by API". Pay as you go has no minimum. Growth ($2k/mo) and Enterprise ($5k/mo) carry minimums. — [Telnyx numbers pricing](https://telnyx.com/pricing/numbers.md)
- Telnyx 800 TFN: 12-month commitment, $500 OTC. — [Telnyx numbers pricing](https://telnyx.com/pricing/numbers.md)
- Twilio's Pricing API returns per-country, account-specific pricing with a monthly `base_price` per number type. — [Twilio Pricing: Phone Numbers resource](https://www.twilio.com/docs/phone-numbers/pricing)
- Sinch: monthly debit from Build Dashboard balance. Numbers or countries missing from the dashboard require going through sales. — [Sinch support](https://support.sinch.com/hc/en-us/articles/55068467192979)
- Twilio regulatory bundles can be created via the REST API (Bundles resource). — [Twilio Bundles API](https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles)

### Inferences
- Search, purchase and release via API exist at Twilio (AvailablePhoneNumbers/IncomingPhoneNumbers), Telnyx, Plivo and Vonage according to general knowledge of their APIs. **These endpoints were not re-verified in this session** (⚠️ to be validated in the official docs before implementation).

### Gaps
- Bandwidth and Vonage: minimum commitments and the exact form of billing were not verified.
- Plivo: no setup fee or minimum visible.

## 5. WhatsApp-specific guidance and programs

### Takeaway
Twilio and Telnyx explicitly document registering their own numbers on WhatsApp. Twilio does so in the self sign-up flow, with the OTP shown in the Console or delivered by email through transcription. Telnyx does so as an ISV/Tech Provider, with API endpoints to start and submit the verification code (release note from 2026-04-02). Plivo has a "WhatsApp" item in its menu, but no guidance on using its numbers was found.

### Cited Findings
- Twilio: Twilio numbers can be used as WhatsApp senders if they meet "the WhatsApp compatibility requirements". It does not support "WhatsApp-provided numbers". — [Twilio WhatsApp self sign-up](https://www.twilio.com/docs/whatsapp/self-sign-up)
- Telnyx, "Register existing Telnyx numbers for WhatsApp if they can receive the one-time verification code". Coverage is "180+ countries" (dated 2 April 2026). — [Telnyx release note](https://telnyx.com/release-notes/whatsapp-business-messaging-telnyx-numbers.md)
- Telnyx Tech Provider prerequisites:
  - a Meta Tech Provider App with `whatsapp_business_messaging` and `whatsapp_business_management` (Advanced Access)
  - an accepted Telnyx partner invitation
  - an enabled Telnyx app link
  - a Telnyx API key
  - Source: [Telnyx Tech Provider docs](https://developers.telnyx.com/docs/messaging/whatsapp/embedded-signup/tech-provider)
- Telnyx API: "Initialize WhatsApp phone number verification" and "Submit verification code" endpoints. — [Telnyx API: initialize](https://developers.telnyx.com/api-reference/whatsapp-phone-numbers/initialize-whatsapp-phone-number-verification.md), [submit](https://developers.telnyx.com/api-reference/whatsapp-phone-numbers/submit-verification-code-for-a-phone-number.md)
- Telnyx: registration fails if the number is already linked to another BSP or WABA, or was not properly disconnected. — [Telnyx WhatsApp docs index](https://developers.telnyx.com/docs/development/llms/messaging-whatsapp-llms-txt)

### Inferences
- Our platform calls the Cloud API directly (our own app or the client's app). We only need the number to receive the OTP. Using Twilio's or Telnyx's WhatsApp product (BSP) is not necessary and would conflict with the "Meta API directly" architecture. The relevant point is simply that both vendors state their numbers can receive Meta's OTP.

### Gaps
- Meta's official list of accepted line types (e.g. whether VoIP/M2M numbers are blocked) was not consulted in this session. See `docs/10-meta-referencia.md` / [Meta: phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers/).
- Vonage, Plivo, Sinch and Bandwidth: no statement found that their numbers work with WhatsApp.
