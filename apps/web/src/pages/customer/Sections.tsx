import type { ReactNode } from 'react';
import { PageHeader } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { TenantCampaignsTab } from '../tenant/CampaignsTab';
import { ConnectionTab } from '../tenant/ConnectionTab';
import { ContactsTab } from '../tenant/ContactsTab';
import { NumberTab } from '../tenant/NumberTab';
import { PhonesPanel } from '../tenant/PhonesPanel';
import { SuppressionsTab } from '../tenant/SuppressionsTab';
import { TemplatesTab } from '../tenant/TemplatesTab';

/** As telas da empresa (as mesmas da área admin), com título próprio na área do cliente. */
function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: (tenantId: string) => ReactNode;
}) {
  const { tenant } = useAuth();
  if (!tenant) return null;
  return (
    <>
      <PageHeader title={title} description={description} />
      {children(tenant.tenantId)}
    </>
  );
}

export const WhatsAppPage = () => (
  <Section
    title="Conexão WhatsApp"
    description="A conta do WhatsApp Business da sua empresa, conectada pela Meta."
  >
    {(id) => <ConnectionTab tenantId={id} />}
  </Section>
);

export const NumberPage = () => (
  <Section
    title="Números"
    description="Os números que enviam as suas mensagens pela API oficial, a saúde de cada um e o seu limite de envio."
  >
    {(id) => (
      <div className="space-y-6">
        <PhonesPanel tenantId={id} />
        <NumberTab tenantId={id} />
      </div>
    )}
  </Section>
);

export const TemplatesPage = () => (
  <Section
    title="Modelos de mensagem"
    description="Toda campanha usa um modelo aprovado pela Meta."
  >
    {(id) => <TemplatesTab tenantId={id} />}
  </Section>
);

export const ContactsPage = () => (
  <Section title="Contatos" description="Suas listas e as importações de planilhas.">
    {(id) => <ContactsTab tenantId={id} />}
  </Section>
);

export const OptOutPage = () => (
  <Section
    title="Opt-out"
    description="Quem pediu para não receber nunca mais entra em um disparo."
  >
    {(id) => <SuppressionsTab tenantId={id} />}
  </Section>
);

export const CustomerCampaignsPage = () => (
  <Section title="Disparos" description="Suas campanhas, do rascunho ao resultado.">
    {(id) => <TenantCampaignsTab tenantId={id} />}
  </Section>
);
