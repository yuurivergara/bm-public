import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  DataTable,
  ErrorAlert,
  Field,
  Input,
  Loading,
  Select,
} from '../../components/ui';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import {
  formatDate,
  formatDateTime,
  formatMillis,
  formatNumber,
  parseReais,
} from '../../lib/format';
import { customerKeys, useBilling, useLedger } from '../../lib/queries';
import type { BillingSummary, Plan } from '../../lib/types';
import { PLANS_KEY } from './Plans';

const STATUS: { value: NonNullable<BillingSummary['subscription']>['status']; label: string }[] = [
  { value: 'trial', label: 'Período de teste' },
  { value: 'active', label: 'Ativa' },
  { value: 'past_due', label: 'Pagamento atrasado' },
  { value: 'cancelled', label: 'Cancelada' },
];

function SubscriptionForm({ tenantId, billing }: { tenantId: string; billing: BillingSummary }) {
  const qc = useQueryClient();
  const plans = useQuery({
    queryKey: PLANS_KEY,
    queryFn: () => api.get<{ data: Plan[] }>('/platform/plans').then((r) => r.data),
  });
  const [planId, setPlanId] = useState(billing.plan?.id ?? '');
  const [status, setStatus] = useState(billing.subscription?.status ?? 'trial');
  const [end, setEnd] = useState(billing.subscription?.currentPeriodEnd?.slice(0, 10) ?? '');
  const save = useMutation({
    mutationFn: () =>
      api.put(`/platform/companies/${tenantId}/subscription`, {
        planId: planId || null,
        status,
        currentPeriodEnd: end ? `${end}T23:59:59-03:00` : null,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: customerKeys.billing(tenantId) }),
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {save.error ? <Alert tone="danger">{errorMessage(save.error)}</Alert> : null}
      {save.isSuccess ? <Alert tone="ok">Assinatura salva.</Alert> : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Plano" htmlFor="sub-plan">
          <Select id="sub-plan" value={planId} onChange={(e) => setPlanId(e.target.value)}>
            <option value="">Sem plano</option>
            {(plans.data ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({formatMillis(p.priceMillis)})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Situação" htmlFor="sub-status">
          <Select
            id="sub-status"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            {STATUS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Vale até" htmlFor="sub-end" optional>
          <Input id="sub-end" type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
      </div>
      <Button type="submit" loading={save.isPending}>
        Salvar assinatura
      </Button>
    </form>
  );
}

function WalletForm({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<'topup' | 'adjust'>('topup');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [local, setLocal] = useState<string>();
  const save = useMutation({
    mutationFn: (amountMillis: number) =>
      api.post<{ balanceMillis: number }>(`/platform/companies/${tenantId}/wallet`, {
        kind,
        amountMillis,
        note,
      }),
    onSuccess: async () => {
      setAmount('');
      setNote('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: customerKeys.billing(tenantId) }),
        qc.invalidateQueries({ queryKey: customerKeys.ledger(tenantId) }),
      ]);
    },
  });
  const errs = fieldErrors(save.error);
  function submit(e: FormEvent) {
    e.preventDefault();
    setLocal(undefined);
    const millis = parseReais(amount);
    if (millis === null || millis === 0) return setLocal('Informe um valor em reais, ex.: 150,00');
    if (kind === 'topup' && millis < 0)
      return setLocal('Recarga é sempre positiva. Para tirar saldo, use ajuste.');
    save.mutate(millis);
  }
  return (
    <form className="space-y-4" onSubmit={submit} noValidate>
      {save.error && !Object.keys(errs).length ? (
        <Alert tone="danger">{errorMessage(save.error)}</Alert>
      ) : null}
      {save.isSuccess ? (
        <Alert tone="ok">Lançado. Saldo agora: {formatMillis(save.data.balanceMillis)}.</Alert>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Tipo" htmlFor="wallet-kind">
          <Select
            id="wallet-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as typeof kind)}
          >
            <option value="topup">Recarga (pagamento recebido)</option>
            <option value="adjust">Ajuste (pode ser negativo)</option>
          </Select>
        </Field>
        <Field label="Valor (R$)" htmlFor="wallet-amount" error={local ?? errs.amountMillis}>
          <Input
            id="wallet-amount"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field
          label="Nota no extrato"
          htmlFor="wallet-note"
          error={errs.note}
          hint="O cliente vê esta nota."
        >
          <Input id="wallet-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <Button type="submit" loading={save.isPending}>
        Lançar na carteira
      </Button>
    </form>
  );
}

function CreditsForm({ tenantId }: { tenantId: string }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api.post<{ credits: number }>(`/platform/companies/${tenantId}/ai-credits`, {
        amount: Number(amount),
        note,
      }),
    onSuccess: async () => {
      setAmount('');
      setNote('');
      await qc.invalidateQueries({ queryKey: customerKeys.billing(tenantId) });
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      {save.error ? <Alert tone="danger">{errorMessage(save.error)}</Alert> : null}
      {save.isSuccess ? (
        <Alert tone="ok">Créditos agora: {formatNumber(save.data.credits)}.</Alert>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Créditos (negativo para tirar)" htmlFor="ai-amount">
          <Input
            id="ai-amount"
            inputMode="numeric"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        <Field label="Motivo" htmlFor="ai-note">
          <Input id="ai-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      <Button
        type="submit"
        variant="secondary"
        loading={save.isPending}
        disabled={!/^-?\d+$/.test(amount) || amount === '0'}
      >
        Lançar créditos
      </Button>
    </form>
  );
}

/** Aba "Cobrança" da empresa, só para quem cuida da cobrança na plataforma. */
export function CompanyBillingTab({ tenantId }: { tenantId: string }) {
  const billing = useBilling(tenantId);
  const ledger = useLedger(tenantId);
  if (billing.isPending) return <Loading />;
  if (billing.error) return <ErrorAlert error={billing.error} retry={() => billing.refetch()} />;
  const b = billing.data;
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm text-muted">Saldo</p>
          <p
            className="font-display text-2xl font-extrabold text-fg tabular"
            data-testid="admin-balance"
          >
            {formatMillis(b.walletBalanceMillis)}
          </p>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm text-muted">Plano</p>
          <p className="font-display text-2xl font-extrabold text-fg">
            {b.plan?.name ?? 'Sem plano'}
          </p>
          {b.subscription?.currentPeriodEnd ? (
            <p className="text-xs text-muted">
              Vale até {formatDate(b.subscription.currentPeriodEnd)}
            </p>
          ) : null}
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm text-muted">Créditos de IA</p>
          <p className="font-display text-2xl font-extrabold text-fg tabular">
            {formatNumber(b.aiCredits)}
          </p>
        </div>
      </div>
      <Card
        title="Assinatura"
        description="Até o pagamento online (gateway), o plano é definido aqui."
      >
        <SubscriptionForm tenantId={tenantId} billing={b} />
      </Card>
      <Card title="Carteira" description="Toda recarga ou ajuste exige nota e fica na auditoria.">
        <WalletForm tenantId={tenantId} />
      </Card>
      <Card title="Créditos de IA">
        <CreditsForm tenantId={tenantId} />
      </Card>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold text-fg">Extrato</h2>
        {ledger.isPending ? (
          <Loading />
        ) : ledger.data && ledger.data.length > 0 ? (
          <DataTable
            rows={ledger.data}
            rowKey={(e) => e.id}
            columns={[
              { key: 'when', header: 'Data', render: (e) => formatDateTime(e.createdAt) },
              { key: 'note', header: 'Nota', render: (e) => e.note ?? '—' },
              {
                key: 'amount',
                header: 'Valor',
                render: (e) => (
                  <span className={e.amountMillis < 0 ? 'text-danger tabular' : 'text-ok tabular'}>
                    {formatMillis(e.amountMillis)}
                  </span>
                ),
              },
            ]}
          />
        ) : (
          <p className="text-sm text-muted">Nenhum lançamento.</p>
        )}
      </section>
    </div>
  );
}
