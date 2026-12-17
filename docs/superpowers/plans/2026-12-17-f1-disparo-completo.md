# F1 — Disparo completo: plano de implementação

> Execução nativa (Musk implementa e testa cada tarefa nesta sessão). Spec: `docs/superpowers/specs/2026-12-17-vendra-saas-design.md` §6.3.

**Objetivo:** o cliente monta e acompanha sozinho um disparo profissional: vários números, agendamento, ondas, A/B,
custo e reserva na carteira, teste antes de enviar, relatórios e a rampa oficial de limite da Meta.

## Restrições globais
- Só API oficial (Cloud API). Nada de rodízio para evadir limite: números dividem a audiência de **uma** operação do
  mesmo cliente e respeitam o limite do portfolio (D-24); número que cai sai, sem substituto automático.
- Formatos de template ricos e a conexão reserva só entram depois de validados em `docs/10` (⚠️ a validar).
- Dinheiro em milésimos; carteira com advisory lock por empresa; toda escrita administrativa auditada na mesma transação.
- Telas responsivas (390/768/1440 sem rolagem horizontal) com e2e e print.

## Decisões do construtor (Musk)
- **Preço da mensagem:** o do plano da assinatura. Sem plano: empresa com usuário de cliente → 409 `no_plan`; empresa
  só da equipe (operação antiga) → grátis, como hoje.
- **Reserva:** ao iniciar/agendar, `reserve` de audiência × preço; exige saldo (409 `insufficient_balance`). Ao concluir,
  cancelar ou finalizar, acerto idempotente: `release` do reservado e `debit` das mensagens aceitas pela Meta ainda não
  cobradas (`campaigns.charged_count`). Incertas e falhas não são cobradas.
- **Agendamento:** a audiência congela ao agendar (status `scheduled`); o motor vira `running` na hora marcada.
- **Ondas:** "até N mensagens a cada M minutos", teto diário e janela de horário (fuso America/Sao_Paulo).
- **Vários números:** `campaign_numbers` (teto opcional por número). Divisão igual entre os sem teto; soma dos tetos menor
  que a audiência → 422. O modelo é resolvido por nome + idioma na WABA de cada número (precisa estar aprovado lá).
  Erro de nível do número pausa só a parte dele; sem número ativo, a campanha pausa.
- **A/B:** `template_b_id` + `ab_split` (% para B), variante sorteada ao congelar a audiência; relatório por variante.
- **Mensagem de teste:** endpoint próprio, empresa aprovada, até 10 por hora, cobrada como mensagem.
- **Números:** a regra "um número por cliente" (D-13) vira o limite `numbers` do plano.
- **Respostas:** mensagem recebida marca `replied_at` no destinatário mais recente do contato (últimas 72 h).

## Tarefas
1. **Migration 0010 + carteira no disparo** — colunas de agendamento/ondas/A/B/custo em `campaigns`, `campaign_numbers`
   (RLS), `phone_number_id`/`variant`/`replied_at` em `campaign_recipients`, `tags` em `phone_numbers`, status
   `scheduled`. Estimativa (`GET …/campaigns/estimate`), reserva, acerto. Testes: saldo insuficiente, sem plano, acerto
   idempotente, incertas não cobradas.
2. **Agendamento e ondas no motor** — `scheduled`→`running`, janela, teto diário, lotes por intervalo. Testes com relógio
   do banco (agendar no passado/futuro, lote cheio espera).
3. **Vários números + A/B no motor** — distribuição, contexto por número, pausa por número, variante por destinatário.
4. **Finalizar e reenviar incertas** — `POST …/finish`, `POST …/retry-uncertain` (confirmação no painel).
5. **Mensagem de teste e números** — `POST /tenants/:id/messages/test`; limite do plano para números; saúde por número
   (último disparo, pendentes); tags.
6. **Rampa de limite** — usuários únicos em 7 e 30 dias, metade do limite, caminho 250→2 mil, verificação da empresa;
   painel + assistente.
7. **Relatórios** — por disparo (contadores, falhas por motivo, série diária, por número e variante, custo, respostas,
   opt-outs, recomendações por regra) e CSV; por número.
8. **Painel** — assistente de disparo novo (números, agendamento, ondas, A/B, custo, teste), acompanhamento com relatório
   e ações, telas de números e rampa. e2e + prints.
9. **Templates ricos** (validar `docs/10` antes), **conexão reserva** (validar), **compra de número** (Twilio, sem gastar
   em teste) — cada um só depois da validação; o que não puder ser validado fica documentado como pendência.
10. **Fechamento** — docs, roadmap, CLAUDE.md, PR, staging.

## Foco de revisão
- Campanha pausada no meio de uma onda não pode perder a reserva nem cobrar duas vezes.
- Reenvio de incertas não pode reenviar quem já tem `wamid`.
- Número removido da WABA no meio da campanha: a parte dele pausa, as outras continuam.
- Janela de horário que cruza a meia-noite (ex.: 20h–2h).
- Agendamento no passado roda na hora.
