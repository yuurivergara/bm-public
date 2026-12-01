-- S7 Embedded Signup (Tech Provider): links de conexão de uso único (FR-PROV-01).
--
-- Sem RLS de propósito, como meta_asset_routes e contact_import_jobs: a página pública /connect/:token
-- precisa achar o cliente pelo token ANTES de existir contexto de cliente. A tabela só guarda o hash do
-- token, IDs e o estado do link (nenhum dado do cliente nem token da Meta); todo o resto (conexão, WABA,
-- números) é gravado depois com withTenant. Os eventos da sessão vão para audit_logs.
create table onboarding_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  token_hash bytea not null unique,          -- sha256 do token (o token em si só aparece no link)
  status text not null default 'pending'
    check (status in ('pending', 'completed', 'revoked')),
  expires_at timestamptz not null,
  created_by uuid references users(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index onboarding_links_tenant_idx on onboarding_links (tenant_id, created_at desc);
create index onboarding_links_created_by_idx on onboarding_links (created_by);

grant select, insert, update on onboarding_links to bm_app;
