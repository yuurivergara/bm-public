import { useQuery } from '@tanstack/react-query';
import { API_BASE, api } from '../lib/api';
import { formatMillis, formatNumber } from '../lib/format';
import { keys, tenantPath } from '../lib/queries';
import type { Funnel, CampaignReport as Report } from '../lib/types';
import { buttonClass, Card, DataTable, ErrorAlert, Loading } from './ui';

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** Funil em barras horizontais: uma cor só (magnitude), com rótulo e número em texto. */
function FunnelBars({ f }: { f: Funnel }) {
  const rows: [string, number, string][] = [
    ['Enviadas', f.sent, 'Saíram para a Meta'],
    ['Entregues', f.delivered, `${pct(f.delivered, f.sent)}% das enviadas`],
    ['Lidas', f.read, `${pct(f.read, f.delivered)}% das entregues`],
    ['Responderam', f.replied, `${pct(f.replied, f.delivered)}% das entregues`],
  ];
  const max = Math.max(1, f.sent);
  return (
    <ul className="space-y-3" aria-label="Funil do disparo">
      {rows.map(([label, n, hint]) => (
        <li key={label} title={`${label}: ${formatNumber(n)} (${hint})`}>
          <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
            <span className="font-medium text-fg">{label}</span>
            <span className="tabular-nums text-muted">
              <span className="font-semibold text-fg">{formatNumber(n)}</span> · {hint}
            </span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-subtle">
            <div
              className="h-full rounded-full bg-accent"
              style={{ width: `${Math.max(n > 0 ? 1.5 : 0, (n / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function CampaignReport({
  tenantId,
  campaignId,
  live,
  canExport,
}: {
  tenantId: string;
  campaignId: string;
  live: boolean;
  canExport: boolean;
}) {
  const q = useQuery({
    queryKey: keys.report(tenantId, campaignId),
    queryFn: () => api.get<Report>(`${tenantPath(tenantId)}/campaigns/${campaignId}/report`),
    refetchInterval: live ? 10_000 : false,
  });
  if (q.isPending) return <Loading text="Montando o relatório…" />;
  if (q.error) return <ErrorAlert error={q.error} retry={() => q.refetch()} />;
  const r = q.data;
  const csv = `${API_BASE}${tenantPath(tenantId)}/campaigns/${campaignId}/export`;
  const [a, b] = r.variants;

  return (
    <div className="space-y-6">
      <Card
        title="Resultado"
        actions={
          canExport ? (
            <a className={buttonClass('secondary', 'sm')} href={csv} download>
              Baixar planilha (CSV)
            </a>
          ) : undefined
        }
      >
        <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
          <FunnelBars f={r.funnel} />
          <dl className="grid grid-cols-2 gap-3 self-start text-sm">
            {(
              [
                ['Falharam', formatNumber(r.funnel.failed)],
                ['Pediram para sair', formatNumber(r.optOuts)],
                ['Sem confirmação', formatNumber(r.funnel.uncertain)],
                ['Na fila', formatNumber(r.funnel.pending)],
                ['Custo', r.cost.priceMillis ? formatMillis(r.cost.chargedMillis) : 'Sem cobrança'],
                ['Reservado', r.cost.reservedMillis ? formatMillis(r.cost.reservedMillis) : '—'],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="rounded-xl border border-line p-3">
                <dt className="text-xs text-muted">{k}</dt>
                <dd className="mt-0.5 font-semibold tabular-nums text-fg">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Card>

      {r.recommendations.length > 0 && (
        <Card title="O que fazer agora">
          <ul className="list-disc space-y-2 pl-5 text-sm text-fg">
            {r.recommendations.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </Card>
      )}

      {a && b && (
        <Card title="Teste A/B" description="Mesmo público dividido entre os dois modelos.">
          <DataTable
            rows={r.variants}
            rowKey={(v) => v.variant}
            columns={[
              {
                key: 'v',
                header: 'Modelo',
                render: (v) => `${v.variant.toUpperCase()}: ${v.template ?? '—'}`,
              },
              { key: 's', header: 'Enviadas', render: (v) => formatNumber(v.sent) },
              {
                key: 'd',
                header: 'Entregues',
                render: (v) => `${formatNumber(v.delivered)} (${pct(v.delivered, v.sent)}%)`,
              },
              {
                key: 'r',
                header: 'Lidas',
                render: (v) => `${formatNumber(v.read)} (${pct(v.read, v.delivered)}%)`,
              },
              {
                key: 'p',
                header: 'Respostas',
                render: (v) => `${formatNumber(v.replied)} (${pct(v.replied, v.delivered)}%)`,
              },
            ]}
          />
        </Card>
      )}

      {r.byNumber.length > 1 && (
        <Card title="Por número">
          <DataTable
            rows={r.byNumber}
            rowKey={(n) => n.phoneNumberId}
            columns={[
              { key: 'n', header: 'Número', render: (n) => n.displayPhone ?? '—' },
              { key: 's', header: 'Enviadas', render: (n) => formatNumber(n.sent) },
              { key: 'd', header: 'Entregues', render: (n) => formatNumber(n.delivered) },
              { key: 'r', header: 'Lidas', render: (n) => formatNumber(n.read) },
              { key: 'f', header: 'Falharam', render: (n) => formatNumber(n.failed) },
              { key: 'q', header: 'Na fila', render: (n) => formatNumber(n.pending) },
            ]}
          />
        </Card>
      )}

      {r.daily.length > 1 && (
        <Card title="Por dia">
          <DataTable
            rows={r.daily}
            rowKey={(d) => d.day}
            columns={[
              {
                key: 'd',
                header: 'Dia',
                render: (d) => d.day.split('-').reverse().join('/'),
              },
              { key: 's', header: 'Enviadas', render: (d) => formatNumber(d.sent) },
              { key: 'e', header: 'Entregues', render: (d) => formatNumber(d.delivered) },
              { key: 'r', header: 'Lidas', render: (d) => formatNumber(d.read) },
              { key: 'f', header: 'Falharam', render: (d) => formatNumber(d.failed) },
            ]}
          />
        </Card>
      )}

      {r.failures.length > 0 && (
        <Card title="Por que falharam">
          <ul className="divide-y divide-line text-sm">
            {r.failures.map((f) => (
              <li key={String(f.code)} className="flex items-start justify-between gap-4 py-2">
                <span className="text-fg">
                  {f.message ?? 'Erro sem descrição'}
                  {f.code ? <span className="text-muted"> (código {f.code})</span> : null}
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-fg">
                  {formatNumber(f.n)}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
