import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Badge,
  Button,
  Card,
  ErrorAlert,
  Input,
  Loading,
  ProgressBar,
  StatusBadge,
} from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime, formatNumber } from '../../lib/format';
import { phoneStatus, qualityRating } from '../../lib/labels';
import { keys, tenantPath, useCapacity, usePhoneHealth } from '../../lib/queries';
import type { CapacityPortfolio, PhoneHealth } from '../../lib/types';

const limitText = (n: number | null) => (n === null ? 'Ilimitado' : `${formatNumber(n)} por dia`);

/** Rampa oficial de limite (docs/10 §5): onde está, o próximo nível e o que falta. */
function RampCard({ p, multi }: { p: CapacityPortfolio; multi: boolean }) {
  const r = p.ramp;
  const pct = Math.round(r.progress * 100);
  return (
    <Card
      title={multi ? `Limite de envio: ${p.name ?? 'conta'}` : 'Limite de envio'}
      description="A Meta limita quantos contatos diferentes a empresa alcança em 24 horas. O limite sobe sozinho com bom uso; aquecimento artificial não ajuda e pode bloquear a conta."
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-line p-3.5">
          <p className="text-xs text-muted">Limite atual</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">{limitText(r.current)}</p>
        </div>
        <div className="rounded-xl border border-line p-3.5">
          <p className="text-xs text-muted">Usado nas últimas 24 h</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
            {formatNumber(p.used24h)}
          </p>
        </div>
        <div className="rounded-xl border border-line p-3.5">
          <p className="text-xs text-muted">Próximo nível</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums text-fg">
            {r.path === 'max' ? 'Já no máximo' : limitText(r.next)}
          </p>
        </div>
      </div>
      {r.path !== 'max' && (
        <div className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <span className="font-medium text-fg">
                {r.path === 'scaling'
                  ? 'Caminho para 2 mil por dia'
                  : `Metade do limite em 7 dias (${formatNumber(r.target)} contatos)`}
              </span>
              <span className="tabular-nums text-muted">{pct}%</span>
            </div>
            <ProgressBar value={pct} label="Progresso para o próximo nível" />
          </div>
          <ol className="space-y-2 text-sm">
            {r.steps.map((s) => (
              <li key={s.text} className="flex items-start gap-2">
                <span
                  aria-hidden
                  className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border text-xs ${s.done ? 'border-ok bg-ok text-white' : 'border-line text-muted'}`}
                >
                  {s.done ? '✓' : ''}
                </span>
                <span className={s.done ? 'text-muted' : 'text-fg'}>
                  {s.text}
                  {s.done && <span className="sr-only"> (feito)</span>}
                </span>
              </li>
            ))}
          </ol>
          {r.blockers.map((b) => (
            <p key={b} className="text-sm font-medium text-warn">
              {b}
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}

function Tags({
  tenantId,
  phone,
  canEdit,
}: {
  tenantId: string;
  phone: PhoneHealth;
  canEdit: boolean;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState('');
  const save = useMutation({
    mutationFn: (tags: string[]) =>
      api.put(`${tenantPath(tenantId)}/phone-numbers/${phone.id}/tags`, { tags }),
    onSuccess: () => {
      setDraft('');
      qc.invalidateQueries({ queryKey: keys.phoneHealth(tenantId) });
    },
  });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {phone.tags.map((t) => (
          <span key={t} className="inline-flex items-center gap-1">
            <Badge>{t}</Badge>
            {canEdit && (
              <button
                type="button"
                className="text-xs text-muted hover:text-danger"
                aria-label={`Remover etiqueta ${t}`}
                onClick={() => save.mutate(phone.tags.filter((x) => x !== t))}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {!phone.tags.length && <span className="text-xs text-muted">Sem etiquetas</span>}
      </div>
      {canEdit && phone.tags.length < 10 && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) save.mutate([...phone.tags, draft.trim()]);
          }}
        >
          <Input
            aria-label={`Nova etiqueta para ${phone.displayPhone ?? 'o número'}`}
            placeholder="Ex.: Lançamento"
            maxLength={30}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="h-9"
          />
          <Button type="submit" size="sm" variant="secondary" loading={save.isPending}>
            Adicionar
          </Button>
        </form>
      )}
      {save.error ? <ErrorAlert error={save.error} /> : null}
    </div>
  );
}

/** Números da empresa: saúde, fila, etiquetas e a rampa de limite. */
export function PhonesPanel({ tenantId }: { tenantId: string }) {
  const { can } = useAuth();
  const health = usePhoneHealth(tenantId);
  const capacity = useCapacity(tenantId);
  if (health.isPending) return <Loading />;
  if (health.error) return <ErrorAlert error={health.error} retry={() => health.refetch()} />;
  const portfolios = capacity.data?.portfolios ?? [];
  if (!health.data.length) return null;

  return (
    <div className="space-y-6">
      <Card
        title={health.data.length > 1 ? `${health.data.length} números` : 'Seu número'}
        description="Saúde de cada número pela Meta e o que está na fila dele."
      >
        <ul className="grid gap-3 lg:grid-cols-2">
          {health.data.map((p) => (
            <li key={p.id} className="space-y-3 rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-fg">{p.displayPhone ?? '—'}</p>
                  <p className="truncate text-xs text-muted">
                    {p.verifiedName ?? '—'}
                    {p.wabaName ? ` · ${p.wabaName}` : ''}
                  </p>
                </div>
                <span className="flex flex-wrap gap-1.5">
                  {p.status && <StatusBadge label={phoneStatus(p.status)} />}
                  <StatusBadge label={qualityRating(p.qualityRating)} />
                </span>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-sm">
                <div>
                  <dt className="text-xs text-muted">Últimas 24 h</dt>
                  <dd className="font-semibold tabular-nums text-fg">{formatNumber(p.sent24h)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Na fila</dt>
                  <dd className="font-semibold tabular-nums text-fg">{formatNumber(p.pending)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">Disparos ativos</dt>
                  <dd className="font-semibold tabular-nums text-fg">
                    {formatNumber(p.activeCampaigns)}
                  </dd>
                </div>
              </dl>
              <p className="text-xs text-muted">
                Último envio: {p.lastSentAt ? formatDateTime(p.lastSentAt) : 'nenhum ainda'}
              </p>
              {p.issues.map((i) => (
                <p key={i} className="text-sm font-medium text-warn">
                  {i}
                </p>
              ))}
              <Tags tenantId={tenantId} phone={p} canEdit={can('numbers.register')} />
            </li>
          ))}
        </ul>
      </Card>
      {portfolios.map((p) => (
        <RampCard key={p.portfolioId} p={p} multi={portfolios.length > 1} />
      ))}
    </div>
  );
}
