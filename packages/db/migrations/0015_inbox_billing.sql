-- Revisão do F2: cobrança de modelo enviado pela caixa de entrada ligada à mensagem, para estornar
-- quando a Meta recusa depois (status failed), quando o envio fica incerto ou preso em "enviando".
alter table wallet_ledger
  add column inbox_message_id uuid references inbox_messages(id) on delete set null;
create index wallet_ledger_inbox_message_idx on wallet_ledger (inbox_message_id);
