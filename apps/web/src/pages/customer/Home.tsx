import { Link } from 'react-router-dom';
import { IconCheck } from '../../components/icons';
import { Badge, buttonClass, cx, Loading } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { formatMillis, formatNumber } from '../../lib/format';
import { APPROVAL_LABELS } from '../../lib/labels';
import {
  connectedPhones,
  useAssets,
  useBilling,
  useCampaigns,
  useLists,
  useTemplates,
} from '../../lib/queries';

interface Step {
  key: string;
  title: string;
  text: string;
  done: boolean;
  to: string;
  action: string;
  /** Passo que ainda não pode ser feito (com o motivo). */
  blocked?: string;
}

/** Checklist de ativação: o que falta para o primeiro disparo, na ordem em que se faz. */
export function useActivationSteps(tenantId: string, approval: string) {
  const assets = useAssets(tenantId);
  const templates = useTemplates(tenantId);
  const lists = useLists(tenantId);
  const campaigns = useCampaigns(tenantId);
  const loading = assets.isPending || templates.isPending || lists.isPending || campaigns.isPending;

  const connected = (assets.data?.portfolios ?? []).some((p) => p.wabas.length > 0);
  const phones = connectedPhones(assets.data);
  const approvedTemplate = (templates.data ?? []).some((t) => t.status === 'APPROVED');
  const hasContacts = (lists.data ?? []).some((l) => l.size > 0);
  const dispatched = (campaigns.data ?? []).length > 0;

  const steps: Step[] = [
    {
      key: 'empresa',
      title: 'Enviar os dados da empresa',
      text: 'CNPJ, site e de onde vêm seus contatos. Conferimos antes do primeiro disparo.',
      done: approval !== 'draft',
      to: '/empresa',
      action: approval === 'rejected' ? 'Corrigir dados' : 'Preencher',
    },
    {
      key: 'whatsapp',
      title: 'Conectar o WhatsApp',
      text: 'Entre com o Facebook e escolha a conta do WhatsApp Business da empresa.',
      done: connected,
      to: '/whatsapp',
      action: 'Conectar',
    },
    {
      key: 'numero',
      title: 'Registrar o número',
      text: 'O número que vai enviar as mensagens, registrado na API oficial.',
      done: phones.length > 0,
      to: '/numero',
      action: 'Ver número',
      blocked: connected ? undefined : 'Conecte o WhatsApp primeiro.',
    },
    {
      key: 'modelos',
      title: 'Ter um modelo aprovado',
      text: 'Toda campanha usa um modelo de mensagem aprovado pela Meta.',
      done: approvedTemplate,
      to: '/modelos',
      action: 'Criar modelo',
      blocked: connected ? undefined : 'Conecte o WhatsApp primeiro.',
    },
    {
      key: 'contatos',
      title: 'Importar contatos',
      text: 'Suba uma planilha com quem aceitou receber mensagens da sua empresa.',
      done: hasContacts,
      to: '/contatos/importar',
      action: 'Importar',
    },
    {
      key: 'disparo',
      title: 'Fazer o primeiro disparo',
      text: 'Escolha o modelo, a lista e o número. A Vendra respeita o seu limite oficial.',
      done: dispatched,
      to: '/disparos/novo',
      action: 'Novo disparo',
      blocked: approval === 'approved' ? undefined : 'Libera quando a empresa for aprovada.',
    },
  ];
  return { steps, loading };
}

function Checklist({ steps }: { steps: Step[] }) {
  const next = steps.find((s) => !s.done && !s.blocked);
  return (
    <ol className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
      {steps.map((s, i) => {
        const isNext = s === next;
        return (
          <li
            key={s.key}
            data-step={s.key}
            data-done={s.done || undefined}
            className={cx(
              'flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-5 sm:p-5',
              isNext && 'bg-accent-soft/40',
            )}
          >
            <span
              className={cx(
                'flex size-9 shrink-0 items-center justify-center rounded-full border text-sm font-semibold tabular',
                s.done
                  ? 'border-ok bg-ok text-canvas'
                  : isNext
                    ? 'border-accent text-accent'
                    : 'border-line-strong text-muted',
              )}
              aria-hidden="true"
            >
              {s.done ? <IconCheck className="size-4" /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className={cx('font-semibold', s.done ? 'text-muted line-through' : 'text-fg')}>
                {s.title}
                {s.done && <span className="sr-only"> (feito)</span>}
              </p>
              <p className="text-sm text-muted">{s.blocked && !s.done ? s.blocked : s.text}</p>
            </div>
            {!s.done && !s.blocked && (
              <Link
                to={s.to}
                className={buttonClass(isNext ? 'primary' : 'secondary', 'md', 'w-full sm:w-auto')}
              >
                {s.action}
              </Link>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function CustomerHomePage() {
  const { me, tenant } = useAuth();
  const tenantId = tenant?.tenantId ?? '';
  const { steps, loading } = useActivationSteps(tenantId, tenant?.approvalStatus ?? 'draft');
  const billing = useBilling(tenantId);
  if (!me || !tenant) return null;
  const approval = APPROVAL_LABELS[tenant.approvalStatus];
  const first = me.user.name.split(' ')[0];
  const done = steps.filter((s) => s.done).length;

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="font-display text-3xl font-extrabold text-fg sm:text-4xl">Olá, {first}.</h1>
        <p className="text-muted">Esta é a conta da {tenant.tenantName} na Vendra.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-2 rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm text-muted">Análise da empresa</p>
          <Badge tone={approval.tone}>{approval.text}</Badge>
          <p className="text-xs text-muted">{approval.hint}</p>
        </div>
        <Link
          to="/cobranca"
          className="space-y-1 rounded-2xl border border-line bg-surface p-4 hover:border-line-strong"
        >
          <p className="text-sm text-muted">Saldo da carteira</p>
          <p className="font-display text-2xl font-extrabold text-fg tabular">
            {billing.data ? formatMillis(billing.data.walletBalanceMillis) : '…'}
          </p>
        </Link>
        <Link
          to="/cobranca"
          className="space-y-1 rounded-2xl border border-line bg-surface p-4 hover:border-line-strong"
        >
          <p className="text-sm text-muted">Plano</p>
          <p className="font-display text-2xl font-extrabold text-fg">
            {billing.data ? (billing.data.plan?.name ?? 'Sem plano') : '…'}
          </p>
          {billing.data?.plan ? (
            <p className="text-xs text-muted">
              {formatNumber(billing.data.usage.numbers)} de{' '}
              {billing.data.plan.limits.numbers ?? '∞'} números
            </p>
          ) : null}
        </Link>
      </div>

      <section className="space-y-4" aria-labelledby="checklist-title">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="checklist-title" className="text-lg font-semibold text-fg">
            Para o primeiro disparo
          </h2>
          <p className="text-sm text-muted tabular">
            {done} de {steps.length} feitos
          </p>
        </div>
        {loading ? <Loading /> : <Checklist steps={steps} />}
      </section>
    </div>
  );
}
