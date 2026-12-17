import { Badge } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { APPROVAL_LABELS } from '../../lib/labels';

/** Início do cliente. O checklist de ativação completo entra na área do cliente (Task 12). */
export function CustomerHomePage() {
  const { me, tenant } = useAuth();
  if (!me || !tenant) return null;
  const approval = APPROVAL_LABELS[tenant.approvalStatus];
  const first = me.user.name.split(' ')[0];
  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <h1 className="font-display text-3xl font-extrabold text-fg sm:text-4xl">Olá, {first}.</h1>
        <p className="text-muted">Esta é a conta da {tenant.tenantName} na Vendra.</p>
      </div>
      <section className="space-y-3 rounded-2xl border border-line bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="text-lg font-semibold text-fg">Análise da empresa</h2>
          <Badge tone={approval.tone}>{approval.text}</Badge>
        </div>
        <p className="text-muted">{approval.hint}.</p>
      </section>
    </div>
  );
}
