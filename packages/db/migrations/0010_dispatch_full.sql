-- 0010 — F1 disparo completo (docs/superpowers/plans/2026-12-17-f1-disparo-completo.md):
-- agendamento, ondas, vários números, A/B, custo e reserva na carteira, respostas e tags de número.

-- Campanha: agendada (audiência congelada, espera a hora marcada).
alter table campaigns drop constraint campaigns_status_check;
alter table campaigns add constraint campaigns_status_check
  check (status in ('draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled', 'failed'));

alter table campaigns
  add column scheduled_at timestamptz,
  -- ondas: até batch_size mensagens a cada batch_interval_minutes; teto por dia; janela de horário
  -- (horas inteiras no fuso America/Sao_Paulo; início > fim cruza a meia-noite)
  add column batch_size integer check (batch_size between 1 and 1000000),
  add column batch_interval_minutes integer check (batch_interval_minutes between 1 and 10080),
  add column daily_cap integer check (daily_cap between 1 and 10000000),
  add column window_start_hour smallint check (window_start_hour between 0 and 23),
  add column window_end_hour smallint check (window_end_hour between 0 and 24),
  -- A/B: modelo B e a porcentagem da audiência que recebe B
  add column template_b_id uuid references message_templates(id),
  add column ab_split smallint check (ab_split between 1 and 99),
  -- custo: preço por mensagem congelado ao iniciar, reserva em aberto e mensagens já cobradas
  add column message_price_millis integer not null default 0 check (message_price_millis >= 0),
  add column reserved_millis bigint not null default 0 check (reserved_millis >= 0),
  add column charged_count integer not null default 0 check (charged_count >= 0),
  add constraint campaigns_ab_check check ((template_b_id is null) = (ab_split is null)),
  add constraint campaigns_batch_check check ((batch_size is null) = (batch_interval_minutes is null)),
  add constraint campaigns_window_check
    check ((window_start_hour is null) = (window_end_hour is null) and
           (window_start_hour is null or window_start_hour <> window_end_hour));
create index campaigns_template_b_idx on campaigns (template_b_id);

-- Números da operação (D-24): cada um com o modelo resolvido na própria WABA e teto opcional.
create table campaign_numbers (
  campaign_id uuid not null references campaigns(id) on delete cascade,
  phone_number_id uuid not null references phone_numbers(id),
  tenant_id uuid not null references tenants(id) on delete cascade,
  template_id uuid not null references message_templates(id),
  template_b_id uuid references message_templates(id),
  cap integer check (cap > 0),
  status text not null default 'active' check (status in ('active', 'paused')),
  pause_reason text,
  primary key (campaign_id, phone_number_id)
);
create index campaign_numbers_phone_idx on campaign_numbers (phone_number_id);
create index campaign_numbers_tenant_idx on campaign_numbers (tenant_id);
create index campaign_numbers_template_idx on campaign_numbers (template_id);
create index campaign_numbers_template_b_idx on campaign_numbers (template_b_id);

alter table campaign_numbers enable row level security;
alter table campaign_numbers force row level security;
create policy tenant_isolation on campaign_numbers
  using (tenant_id = app.current_tenant()) with check (tenant_id = app.current_tenant());
grant select, insert, update, delete on campaign_numbers to bm_app;

-- Campanhas que já existem: o número único vira o primeiro da operação.
insert into campaign_numbers (campaign_id, phone_number_id, tenant_id, template_id)
select id, phone_number_id, tenant_id, template_id from campaigns;

-- Destinatário: número que envia, variante do A/B e resposta recebida.
alter table campaign_recipients
  add column phone_number_id uuid references phone_numbers(id),
  add column variant char(1) not null default 'a' check (variant in ('a', 'b')),
  add column replied_at timestamptz;
update campaign_recipients r set phone_number_id = c.phone_number_id
  from campaigns c where c.id = r.campaign_id;
create index campaign_recipients_phone_idx on campaign_recipients (phone_number_id);
-- o motor busca pendentes por (campanha, número)
create index campaign_recipients_pending_idx on campaign_recipients (campaign_id, phone_number_id, id)
  where status = 'pending';

-- Números: etiquetas livres do cliente.
alter table phone_numbers add column tags text[] not null default '{}';
-- ondas e teto diário contam os envios recentes da campanha
create index campaign_recipients_sent_idx on campaign_recipients (campaign_id, sent_at)
  where sent_at is not null;
