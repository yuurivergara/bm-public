import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  ConfirmDialog,
  cx,
  EmptyState,
  ErrorAlert,
  Field,
  Loading,
  Modal,
  PageHeader,
  Textarea,
} from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { APPROVAL_LABELS } from '../../lib/labels';
import type { ApprovalStatus, CompanyProfile, MonthlyVolume } from '../../lib/types';

const TABS: { status: ApprovalStatus; label: string }[] = [
  { status: 'submitted', label: 'Em análise' },
  { status: 'rejected', label: 'Precisam de ajuste' },
  { status: 'approved', label: 'Aprovadas' },
  { status: 'draft', label: 'Sem dados' },
];

const VOLUME: Record<MonthlyVolume, string> = {
  'ate-10k': 'até 10 mil/mês',
  '10k-100k': '10 mil a 100 mil/mês',
  '100k-1m': '100 mil a 1 milhão/mês',
  'acima-1m': 'mais de 1 milhão/mês',
};

const formatCnpj = (c: string | null) =>
  c && /^\d{14}$/.test(c)
    ? c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
    : (c ?? '—');

const approvalsKey = (status: ApprovalStatus) => ['approvals', status] as const;

function CompanyCard({
  c,
  onApprove,
  onReject,
}: {
  c: CompanyProfile & { createdAt?: string };
  onApprove?: () => void;
  onReject?: () => void;
}) {
  const label = APPROVAL_LABELS[c.approvalStatus];
  return (
    <li
      className="space-y-4 rounded-2xl border border-line bg-surface p-4 sm:p-5"
      data-company={c.id}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            to={`/admin/clientes/${c.id}`}
            className="text-lg font-semibold text-fg hover:underline"
          >
            {c.name}
          </Link>
          <p className="text-sm text-muted">{c.legalName ?? 'Razão social não informada'}</p>
        </div>
        <Badge tone={label.tone}>{label.text}</Badge>
      </div>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-muted">CNPJ</dt>
          <dd className="text-fg tabular">{formatCnpj(c.cnpj)}</dd>
        </div>
        <div>
          <dt className="text-muted">Site</dt>
          <dd className="truncate">
            {c.website ? (
              <a
                href={c.website}
                target="_blank"
                rel="noreferrer noopener"
                className="text-fg underline underline-offset-4"
              >
                {c.website.replace(/^https?:\/\//, '')}
              </a>
            ) : (
              '—'
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Segmento</dt>
          <dd className="text-fg">{c.segment ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-muted">Volume</dt>
          <dd className="text-fg">{c.monthlyVolume ? VOLUME[c.monthlyVolume] : '—'}</dd>
        </div>
        <div className="sm:col-span-2 lg:col-span-4">
          <dt className="text-muted">Origem dos contatos</dt>
          <dd className="whitespace-pre-line text-fg">{c.contactsOrigin ?? '—'}</dd>
        </div>
        {c.approvalNote ? (
          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-muted">Nota da análise</dt>
            <dd className="text-fg">{c.approvalNote}</dd>
          </div>
        ) : null}
      </dl>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="text-xs text-muted">
          {c.submittedAt
            ? `Enviado em ${formatDateTime(c.submittedAt)}`
            : 'Ainda não enviou os dados'}
          {c.approvedAt ? `. Aprovado em ${formatDateTime(c.approvedAt)}` : ''}
        </p>
        {(onApprove || onReject) && (
          <div className="flex w-full gap-2 sm:w-auto">
            {onReject && (
              <Button variant="secondary" className="flex-1 sm:flex-none" onClick={onReject}>
                Pedir ajuste
              </Button>
            )}
            {onApprove && (
              <Button className="flex-1 sm:flex-none" onClick={onApprove}>
                Aprovar
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/** Fila de análise das empresas antes do primeiro disparo (D-20). */
export function ApprovalsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<ApprovalStatus>('submitted');
  const [approving, setApproving] = useState<CompanyProfile>();
  const [rejecting, setRejecting] = useState<CompanyProfile>();
  const [note, setNote] = useState('');
  const [done, setDone] = useState<string>();
  const list = useQuery({
    queryKey: approvalsKey(status),
    queryFn: () =>
      api.get<{ data: CompanyProfile[] }>('/platform/approvals', { status }).then((r) => r.data),
  });

  const decide = useMutation({
    mutationFn: (v: { id: string; decision: 'approve' | 'reject'; note?: string }) =>
      api.post<CompanyProfile>(
        `/platform/approvals/${v.id}/${v.decision}`,
        v.note ? { note: v.note } : {},
      ),
    onSuccess: async (c, v) => {
      setDone(
        v.decision === 'approve'
          ? `${c.name} aprovada. O dono recebeu um e-mail.`
          : `Pedido de ajuste enviado para ${c.name}.`,
      );
      setApproving(undefined);
      setRejecting(undefined);
      setNote('');
      await qc.invalidateQueries({ queryKey: ['approvals'] });
    },
  });

  return (
    <>
      <PageHeader
        title="Aprovações"
        description="Confira CNPJ, site e origem dos contatos antes de liberar o primeiro disparo."
      />
      <div className="-mx-4 mb-6 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <div
          className="flex min-w-max gap-1 rounded-xl bg-subtle p-1"
          role="tablist"
          aria-label="Situação"
        >
          {TABS.map((t) => (
            <button
              key={t.status}
              type="button"
              role="tab"
              aria-selected={status === t.status}
              onClick={() => {
                setStatus(t.status);
                setDone(undefined);
              }}
              className={cx(
                'rounded-lg px-4 py-2 text-sm font-medium whitespace-nowrap',
                status === t.status ? 'bg-surface text-fg shadow-xs' : 'text-muted hover:text-fg',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      {done ? (
        <div className="mb-4">
          <Alert tone="ok">{done}</Alert>
        </div>
      ) : null}
      {list.isPending ? (
        <Loading />
      ) : list.error ? (
        <ErrorAlert error={list.error} retry={() => list.refetch()} />
      ) : list.data.length === 0 ? (
        <EmptyState
          title={status === 'submitted' ? 'Nenhuma empresa esperando análise' : 'Nada por aqui'}
          description={
            status === 'submitted'
              ? 'Quando um cliente enviar os dados, ele aparece aqui.'
              : undefined
          }
        />
      ) : (
        <ul className="space-y-4">
          {list.data.map((c) => (
            <CompanyCard
              key={c.id}
              c={c}
              onApprove={
                c.approvalStatus === 'submitted' || c.approvalStatus === 'rejected'
                  ? () => setApproving(c)
                  : undefined
              }
              onReject={c.approvalStatus === 'submitted' ? () => setRejecting(c) : undefined}
            />
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!approving}
        title={`Aprovar ${approving?.name ?? ''}?`}
        message="Os disparos ficam liberados e o dono da conta recebe um e-mail."
        confirmText="Aprovar empresa"
        loading={decide.isPending}
        error={decide.error}
        onConfirm={() => approving && decide.mutate({ id: approving.id, decision: 'approve' })}
        onClose={() => setApproving(undefined)}
      />
      <Modal
        open={!!rejecting}
        onClose={() => setRejecting(undefined)}
        title={`Pedir ajuste: ${rejecting?.name ?? ''}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setRejecting(undefined)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              loading={decide.isPending}
              disabled={note.trim().length < 5}
              onClick={() =>
                rejecting &&
                decide.mutate({ id: rejecting.id, decision: 'reject', note: note.trim() })
              }
            >
              Enviar pedido de ajuste
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {decide.error ? <Alert tone="danger">{errorMessage(decide.error)}</Alert> : null}
          <Field
            label="O que o cliente precisa corrigir"
            htmlFor="reject-note"
            hint="O texto vai por e-mail e aparece na tela Empresa do cliente."
          >
            <Textarea
              id="reject-note"
              rows={4}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
        </div>
      </Modal>
    </>
  );
}
