-- F1 (f1-11): vários números por cliente até o limite `numbers` do plano (D-24 substitui D-13).
-- Um número do estoque continua com um só cliente por vez (number_assignments_one_active).
drop index number_assignments_one_per_tenant;

-- D-25: número comprado conosco é cobrado à parte. Preço mensal por número (milésimos de real);
-- a primeira mensalidade sai da carteira na compra.
alter table plans
  add column number_price_millis bigint not null default 0 check (number_price_millis >= 0);
