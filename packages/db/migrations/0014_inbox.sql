-- 0014 — F2 caixa de entrada (docs/superpowers/plans/2026-12-17-f2-caixa-de-entrada.md, docs/10 §15).
-- Conversa = contato × número da empresa. O contato é identificado pelo BSUID (user_id) e/ou telefone
-- (o telefone pode faltar quando o usuário adota username, docs/10 §0 item 2).
create table conversations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  phone_number_id uuid not null references phone_numbers(id) on delete cascade,
  wa_user_id text,
  wa_phone text,
  profile_name text,
  status text not null default 'open' check (status in ('open', 'closed')),
  assigned_user_id uuid references users(id) on delete set null,
  -- janela de atendimento: last_inbound_at + 24 h
  last_inbound_at timestamptz,
  last_message_at timestamptz not null default now(),
  last_preview text,
  unread_count integer not null default 0 check (unread_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversations_identity_check check (wa_user_id is not null or wa_phone is not null)
);
create unique index conversations_user_uq on conversations (phone_number_id, wa_user_id)
  where wa_user_id is not null;
create unique index conversations_phone_uq on conversations (phone_number_id, wa_phone)
  where wa_phone is not null;
create index conversations_tenant_recent_idx on conversations (tenant_id, last_message_at desc);
create index conversations_assigned_idx on conversations (assigned_user_id);
create index conversations_phone_idx on conversations (phone_number_id);

-- Mídia recebida (baixada ao chegar: o ID de webhook vale 7 dias) ou enviada pelo painel.
create table inbox_media (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  meta_media_id text,
  mime_type text not null,
  sha256 text,
  size_bytes bigint,
  filename text,
  storage_key text,
  status text not null default 'pending' check (status in ('pending', 'stored', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index inbox_media_tenant_idx on inbox_media (tenant_id);

create table inbox_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  conversation_id uuid not null references conversations(id) on delete cascade,
  -- note = nota interna (nunca sai para a Meta) ou aviso do sistema (type = 'system')
  direction text not null check (direction in ('in', 'out', 'note')),
  wamid text unique,
  type text not null,
  body text,
  payload jsonb not null default '{}',
  media_id uuid references inbox_media(id) on delete set null,
  reply_to_wamid text,
  -- saída: sending, accepted, sent, delivered, read, failed; entrada: received
  status text not null,
  error_code integer,
  error_message text,
  sent_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index inbox_messages_conversation_idx on inbox_messages (conversation_id, created_at);
create index inbox_messages_tenant_idx on inbox_messages (tenant_id);
create index inbox_messages_media_idx on inbox_messages (media_id);
create index inbox_messages_sent_by_idx on inbox_messages (sent_by);

-- Fila do download de mídia: o worker varre todas as empresas (sem RLS, como campaign_dispatch).
create table media_download_queue (
  media_id uuid primary key references inbox_media(id) on delete cascade,
  tenant_id uuid not null references tenants(id) on delete cascade,
  attempts integer not null default 0,
  next_at timestamptz not null default now()
);
create index media_download_queue_next_idx on media_download_queue (next_at);
create index media_download_queue_tenant_idx on media_download_queue (tenant_id);

create table quick_replies (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  shortcut text not null check (shortcut ~ '^[a-z0-9-]{1,30}$'),
  body text not null check (length(body) between 1 and 4096),
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, shortcut)
);
create index quick_replies_created_by_idx on quick_replies (created_by);

do $$
declare t text;
begin
  foreach t in array array['conversations', 'inbox_media', 'inbox_messages', 'quick_replies'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant())',
      t);
    execute format('grant select, insert, update, delete on %I to bm_app', t);
  end loop;
end $$;
grant select, insert, update, delete on media_download_queue to bm_app;
