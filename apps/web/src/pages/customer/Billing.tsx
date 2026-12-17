import {
  Card,
  DataTable,
  EmptyState,
  ErrorAlert,
  Loading,
  PageHeader,
  ProgressBar,
} from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { formatDate, formatDateTime, formatMillis, formatNumber } from '../../lib/format';
import { useBilling, useLedger } from '../../lib/queries';
import type { BillingSummary, LedgerEntry, PlanLimitKey } from '../../lib/types';

/** ⚠️ Confirmar que a caixa existe (mesmo endereço do site). */
const CONTACT_EMAIL = 'contato@vendra.comano.com.br';

const SUBSCRIPTION: Record<NonNullable<BillingSummary['subscription']>['status'], string> = {
  trial: 'Período de teste',
  active: 'Ativa',
  past_due: 'Pagamento atrasado',
  cancelled: 'Cancelada',
};

const KIND: Record<LedgerEntry['kind'], string> = {
  topup: 'Recarga',
  debit: 'Mensagens enviadas',
  reserve: 'Reserva de disparo',
  release: 'Devolução de reserva',
  adjust: 'Ajuste',
};

const USAGE: { key: keyof BillingSummary['usage'] & PlanLimitKey; label: string }[] = [
  { key: 'numbers', label: 'Números' },
  { key: 'users', label: 'Usuários' },
  { key: 'contacts', label: 'Contatos' },
  { key: 'lists', label: 'Listas' },
  { key: 'templates', label: 'Modelos' },
];

export function BillingPage() {
  const { tenant } = useAuth();
  const tenantId = tenant?.tenantId ?? '';
  const billing = useBilling(tenantId);
  const ledger = useLedger(tenantId);

  if (billing.isPending) return <Loading />;
  if (billing.error) return <ErrorAlert error={billing.error} retry={() => billing.refetch()} />;
  const b = billing.data;

  return (
    <>
      <PageHeader title="Cobrança" description="Plano, saldo da carteira e extrato." />
      <div className="space-y-6">
        <div className="grid gap-4 md:grid-cols-2">
          <Card title="Saldo da carteira">
            <p className="font-display text-4xl font-extrabold text-fg tabular">
              {formatMillis(b.walletBalanceMillis)}
            </p>
            <p className="mt-2 text-sm text-muted">
              Cada mensagem enviada desconta{' '}
              {b.plan ? (
                <strong className="text-fg">{formatMillis(b.plan.messagePriceMillis, true)}</strong>
              ) : (
                'o preço do seu plano'
              )}
              . A recarga pelo painel chega com o pagamento online; por enquanto, fale com a gente
              em{' '}
              <a className="text-fg underline underline-offset-4" href={`mailto:${CONTACT_EMAIL}`}>
                {CONTACT_EMAIL}
              </a>
              .
            </p>
            <p className="mt-3 text-sm text-muted">
              Créditos de IA:{' '}
              <strong className="text-fg tabular">{formatNumber(b.aiCredits)}</strong>
            </p>
          </Card>
          <Card title="Plano">
            {b.plan ? (
              <div className="space-y-2">
                <p className="font-display text-3xl font-extrabold text-fg">{b.plan.name}</p>
                <p className="text-muted">{formatMillis(b.plan.priceMillis)} por mês</p>
                {b.subscription ? (
                  <p className="text-sm text-muted">
                    Assinatura: {SUBSCRIPTION[b.subscription.status]}
                  </p>
                ) : null}
                {b.subscription?.currentPeriodEnd ? (
                  <p className="text-sm text-muted">
                    Renova em {formatDate(b.subscription.currentPeriodEnd)}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-muted">
                Sua conta está no período de teste, sem plano definido. Fale com a gente para
                escolher o plano da sua operação.
              </p>
            )}
          </Card>
        </div>

        <Card title="Uso do plano">
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {USAGE.map((u) => {
              const limit = b.plan?.limits[u.key];
              const used = b.usage[u.key];
              return (
                <li key={u.key} className="space-y-2">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="text-fg">{u.label}</span>
                    <span className="text-muted tabular">
                      {formatNumber(used)}{' '}
                      {limit != null ? `de ${formatNumber(limit)}` : '(sem limite)'}
                    </span>
                  </div>
                  {limit != null ? (
                    <ProgressBar value={limit ? Math.min(100, (used / limit) * 100) : 100} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Card>

        <section className="space-y-3" aria-labelledby="extrato">
          <h2 id="extrato" className="text-lg font-semibold text-fg">
            Extrato
          </h2>
          {ledger.isPending ? (
            <Loading />
          ) : ledger.error ? (
            <ErrorAlert error={ledger.error} retry={() => ledger.refetch()} />
          ) : ledger.data.length === 0 ? (
            <EmptyState
              title="Nenhum lançamento ainda"
              description="Recargas e mensagens enviadas aparecem aqui."
            />
          ) : (
            <DataTable
              rows={ledger.data}
              rowKey={(e) => e.id}
              columns={[
                { key: 'when', header: 'Data', render: (e) => formatDateTime(e.createdAt) },
                { key: 'kind', header: 'Lançamento', render: (e) => KIND[e.kind] },
                { key: 'note', header: 'Descrição', render: (e) => e.note ?? '—' },
                {
                  key: 'amount',
                  header: 'Valor',
                  render: (e) => (
                    <span
                      className={e.amountMillis < 0 ? 'text-danger tabular' : 'text-ok tabular'}
                    >
                      {e.amountMillis > 0 ? '+' : ''}
                      {formatMillis(e.amountMillis)}
                    </span>
                  ),
                },
              ]}
            />
          )}
        </section>
      </div>
    </>
  );
}
