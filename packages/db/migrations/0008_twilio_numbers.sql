-- Twilio como fornecedor dos números de envio (decisão de 01/12: o número é sempre do operador).
-- Compra, cancelamento e o código de verificação por ligação (code_method=VOICE) por API.

alter table number_providers drop constraint number_providers_api_kind_check;
alter table number_providers add constraint number_providers_api_kind_check
  check (api_kind in ('manual', 'sms_webhook', 'voice_transcription', 'twilio'));

-- SID do número no fornecedor (Twilio: PN…), para cancelar e reapontar o webhook de voz.
alter table number_inventory add column provider_ref text unique;

-- ---------------------------------------------------------------------------
-- Pedidos de código por ligação à espera da chamada da Meta no número do fornecedor.
--
-- Sem RLS de propósito, como onboarding_links: o webhook de voz da Twilio só traz o número
-- chamado e precisa achar o cliente ANTES de existir contexto de cliente. A tabela guarda só IDs,
-- o estado e o código cifrado (envelope encryption); a verificação e o registro do número são
-- feitos depois com withTenant. Chamada sem pedido em aberto é recusada.
-- ---------------------------------------------------------------------------
create table number_code_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  inventory_id uuid not null references number_inventory(id),
  phone_number_id uuid not null references phone_numbers(id) on delete cascade,
  status text not null default 'waiting'
    check (status in ('waiting', 'listening', 'captured', 'verified', 'failed', 'expired')),
  -- idioma da ligação da Meta (o mesmo do request_code), usado no reconhecimento de fala
  language text not null default 'pt-BR',
  call_sid text,
  attempts integer not null default 0,
  code_enc bytea,
  key_id text,
  error text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index number_code_requests_tenant_idx on number_code_requests (tenant_id);
create index number_code_requests_inventory_idx on number_code_requests (inventory_id, created_at desc);
create index number_code_requests_phone_idx on number_code_requests (phone_number_id);

grant select, insert, update on number_code_requests to bm_app;
