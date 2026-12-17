-- 0009 — SaaS Vendra (D-17…D-28, docs/superpowers/specs/2026-12-17-vendra-saas-design.md §6.1–6.2):
-- contas de cliente, membros por empresa, aprovação antes do 1º disparo, projetos, planos,
-- assinatura, carteira e créditos de IA, códigos por e-mail e fila de e-mails.

-- Usuários: admin da plataforma (como até hoje) ou usuário de cliente.
alter table users
  add column kind text not null default 'platform' check (kind in ('platform', 'customer')),
  add column email_verified_at timestamptz;
update users set email_verified_at = coalesce(email_verified_at, created_at);

-- Empresa: perfil e aprovação (D-20). Empresas que já existem ficam aprovadas.
alter table tenants
  add column approval_status text not null default 'approved'
    check (approval_status in ('draft', 'submitted', 'approved', 'rejected')),
  add column approval_note text,
  add column approved_at timestamptz,
  add column approved_by uuid references users(id) on delete set null,
  add column submitted_at timestamptz,
  add column website text,
  add column segment text,
  add column contacts_origin text,
  add column monthly_volume text;
create index tenants_approval_idx on tenants (approval_status);
create index tenants_approved_by_idx on tenants (approved_by);

-- Membros: quem do cliente acessa qual empresa.
create table tenant_members (
  tenant_id uuid not null references tenants(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'agent', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index tenant_members_user_idx on tenant_members (user_id);

-- A sessão precisa das empresas de um usuário antes de existir contexto de tenant: função
-- security definer que lê só as linhas desse usuário (a RLS continua valendo no acesso direto).
create or replace function app.memberships_of(uid uuid)
returns table (tenant_id uuid, role text, tenant_name text, approval_status text, tenant_status text)
language sql stable security definer set search_path = public, app as $$
  select m.tenant_id, m.role, t.name, t.approval_status, t.status::text
  from tenant_members m join tenants t on t.id = m.tenant_id
  where m.user_id = uid
  order by m.created_at
$$;
revoke all on function app.memberships_of(uuid) from public;
grant execute on function app.memberships_of(uuid) to bm_app;

-- Projetos (pastas) por empresa (D-23).
create table projects (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  color text not null default '#ff7a2f' check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index projects_tenant_idx on projects (tenant_id, name);

alter table phone_numbers add column project_id uuid references projects(id) on delete set null;
alter table contact_lists add column project_id uuid references projects(id) on delete set null;
alter table message_templates add column project_id uuid references projects(id) on delete set null;
alter table campaigns add column project_id uuid references projects(id) on delete set null;
create index phone_numbers_project_idx on phone_numbers (project_id);
create index contact_lists_project_idx on contact_lists (project_id);
create index message_templates_project_idx on message_templates (project_id);
create index campaigns_project_idx on campaigns (project_id);

-- Planos (catálogo da plataforma, sem tenant). Valores em milésimos de real (inteiros).
create table plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9-]{2,40}$'),
  name text not null,
  description text,
  price_millis bigint not null default 0 check (price_millis >= 0),
  message_price_millis bigint not null default 0 check (message_price_millis >= 0),
  ai_credits_monthly integer not null default 0 check (ai_credits_monthly >= 0),
  limits jsonb not null default '{}',
  public boolean not null default true,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table subscriptions (
  tenant_id uuid primary key references tenants(id) on delete cascade,
  plan_id uuid references plans(id) on delete set null,
  status text not null default 'trial' check (status in ('trial', 'active', 'past_due', 'cancelled')),
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index subscriptions_plan_idx on subscriptions (plan_id);

-- Carteira e créditos de IA: livros-razão imutáveis (o saldo é a soma).
create table wallet_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  kind text not null check (kind in ('topup', 'debit', 'reserve', 'release', 'adjust')),
  amount_millis bigint not null check (amount_millis <> 0),
  campaign_id uuid references campaigns(id) on delete set null,
  note text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index wallet_ledger_tenant_idx on wallet_ledger (tenant_id, created_at desc);
create index wallet_ledger_campaign_idx on wallet_ledger (campaign_id);
create index wallet_ledger_created_by_idx on wallet_ledger (created_by);

create table ai_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenants(id) on delete cascade,
  kind text not null check (kind in ('grant', 'usage', 'adjust', 'purchase')),
  amount integer not null check (amount <> 0),
  note text,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index ai_credit_ledger_tenant_idx on ai_credit_ledger (tenant_id, created_at desc);
create index ai_credit_ledger_created_by_idx on ai_credit_ledger (created_by);

do $$
declare t text;
begin
  foreach t in array array['tenant_members', 'projects', 'subscriptions', 'wallet_ledger', 'ai_credit_ledger']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format(
      'create policy tenant_isolation on %I using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant())',
      t
    );
  end loop;
end $$;

-- Códigos enviados por e-mail (verificação de cadastro e troca de senha). Sem tenant.
create table email_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  purpose text not null check (purpose in ('verify_email', 'reset_password')),
  code_hash bytea not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index email_tokens_user_idx on email_tokens (user_id, purpose, created_at desc);

-- Códigos de recuperação do 2FA (uso único). Sem tenant.
create table recovery_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  code_hash bytea not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index recovery_codes_user_idx on recovery_codes (user_id);

-- Fila de e-mails: tudo que a plataforma manda fica registrado; o envio é por SMTP quando configurado.
create table email_outbox (
  id uuid primary key default gen_random_uuid(),
  to_email citext not null,
  subject text not null,
  body_text text not null,
  body_html text,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index email_outbox_status_idx on email_outbox (status, created_at);

grant select, insert, update, delete on tenant_members, projects to bm_app;
grant select, insert, update on plans, subscriptions to bm_app;
grant select, insert on wallet_ledger, ai_credit_ledger to bm_app;
grant select, insert, update on email_tokens, email_outbox to bm_app;
grant select, insert, update, delete on recovery_codes to bm_app;
