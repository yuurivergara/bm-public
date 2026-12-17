-- F1 (f1-10): conexão reserva por conta do WhatsApp. Outro token do mesmo cliente (ex.: app
-- próprio dele) para a MESMA WABA; o motor troca sozinho quando a principal cai. Não é rodízio de
-- contas nem de números: os ativos são os mesmos.
alter table whatsapp_accounts
  add column standby_connection_id uuid references meta_connections(id) on delete set null,
  add constraint whatsapp_accounts_standby_differs
    check (standby_connection_id is null or standby_connection_id <> connection_id);

create index whatsapp_accounts_standby_idx on whatsapp_accounts (standby_connection_id);
