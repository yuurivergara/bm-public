import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, ErrorAlert, Loading, StatusBadge } from '../../components/ui';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime } from '../../lib/format';
import { onboardingLinkStatus } from '../../lib/labels';
import { keys, tenantPath, useOnboardingLinks } from '../../lib/queries';
import type { OnboardingLink, OnboardingLinks } from '../../lib/types';

/**
 * Conexão pelo Facebook (Embedded Signup do Tech Provider): o operador gera um link de uso único e
 * manda ao cliente; o cliente conecta a própria empresa e o número, e a plataforma cadastra tudo.
 */
export function FacebookLinkCard({
  tenantId,
  connected,
}: {
  tenantId: string;
  connected: boolean;
}) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const links = useOnboardingLinks(tenantId);
  const [created, setCreated] = useState<OnboardingLink | null>(null);
  const [copied, setCopied] = useState(false);

  const create = useMutation({
    mutationFn: () => api.post<OnboardingLink>(`${tenantPath(tenantId)}/onboarding-links`),
    onSuccess: (link) => {
      setCreated(link);
      setCopied(false);
      qc.invalidateQueries({ queryKey: keys.onboardingLinks(tenantId) });
    },
  });
  const revoke = useMutation({
    mutationFn: (id: string) =>
      api.post<OnboardingLinks>(`${tenantPath(tenantId)}/onboarding-links/${id}/revoke`),
    onSuccess: (data, id) => {
      qc.setQueryData(keys.onboardingLinks(tenantId), data);
      if (created?.id === id) setCreated(null);
    },
  });

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  // Quando o cliente conclui, a conexão e o número aparecem sem recarregar a página.
  const completedCount = links.data?.links.filter((l) => l.status === 'completed').length;
  const seen = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (completedCount === undefined) return;
    if (seen.current !== undefined && completedCount > seen.current) {
      qc.invalidateQueries({ queryKey: keys.assets(tenantId) });
      qc.invalidateQueries({ queryKey: keys.tenantNumber(tenantId) });
      setCreated(null);
    }
    seen.current = completedCount;
  }, [completedCount, qc, tenantId]);

  if (links.isPending) return <Loading />;
  if (links.error) return <ErrorAlert error={links.error} retry={() => links.refetch()} />;
  const { enabled, links: list } = links.data;

  return (
    <Card
      title="Conectar pelo Facebook (recomendado)"
      description={
        connected
          ? 'Para trocar a conta ou reconectar, gere um novo link para o cliente.'
          : 'O cliente conecta a empresa e o número dele sozinho, em poucos minutos.'
      }
    >
      <div className="space-y-4">
        {!enabled ? (
          <Alert tone="warn" title="Ainda não disponível">
            A conexão pelo Facebook ainda não foi configurada na plataforma. Enquanto isso, use a
            conexão por token abaixo.
          </Alert>
        ) : (
          <>
            <ol className="list-decimal space-y-1 pl-5 text-sm text-fg/90">
              <li>
                Gere o link e envie ao cliente (WhatsApp, e-mail…). Ele vale por 7 dias e só uma
                vez.
              </li>
              <li>
                O cliente entra com o Facebook dele, escolhe (ou cria) a empresa e a conta do
                WhatsApp e confirma o número com o código que chega por SMS ou ligação.
              </li>
              <li>
                Pronto: a plataforma cadastra a conta, ativa os avisos da Meta e registra o número.
                Só falta o cliente cadastrar a forma de pagamento no WhatsApp Manager dele.
              </li>
            </ol>
            <p className="text-xs text-muted">
              Nunca peça login ou senha do Facebook: quem faz tudo é o próprio cliente, na tela da
              Meta.
            </p>
            {can('assets.write') && (
              <Button loading={create.isPending} onClick={() => create.mutate()}>
                Gerar link de conexão
              </Button>
            )}
            {create.error && <ErrorAlert error={create.error} />}
            {created?.url && (
              <Alert tone="ok" title="Link pronto: envie ao cliente">
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <code className="min-w-0 flex-1 break-all rounded bg-surface px-2 py-1 text-xs">
                    {created.url}
                  </code>
                  <Button size="sm" variant="secondary" onClick={() => copy(created.url as string)}>
                    {copied ? 'Copiado' : 'Copiar'}
                  </Button>
                </div>
                <p className="mt-1 text-xs">
                  Por segurança este endereço não aparece de novo. Se perder, gere outro.
                </p>
              </Alert>
            )}
          </>
        )}

        {list.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium text-fg">Links gerados</p>
            <ul className="divide-y divide-line rounded-xl border border-line">
              {list.map((l) => (
                <li
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                >
                  <span className="text-sm text-muted">
                    Criado em {formatDateTime(l.createdAt)}
                    {l.status === 'completed' && l.completedAt
                      ? ` · usado em ${formatDateTime(l.completedAt)}`
                      : l.status === 'pending'
                        ? ` · vale até ${formatDateTime(l.expiresAt)}`
                        : ''}
                  </span>
                  <span className="flex items-center gap-2">
                    <StatusBadge label={onboardingLinkStatus(l.status)} />
                    {l.status === 'pending' && can('assets.write') && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={revoke.isPending && revoke.variables === l.id}
                        onClick={() => revoke.mutate(l.id)}
                      >
                        Cancelar
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {revoke.error && <ErrorAlert error={revoke.error} />}
          </div>
        )}
      </div>
    </Card>
  );
}
