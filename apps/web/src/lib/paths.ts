import { useParams } from 'react-router-dom';
import { useAuth } from './auth';

/** Seções de uma empresa (mesmos nomes nas duas áreas). '' = visão geral. */
export type Section = '' | 'whatsapp' | 'numero' | 'modelos' | 'contatos' | 'opt-out' | 'disparos';

export interface Paths {
  section: (tenantId: string, section: Section) => string;
  importContacts: (tenantId: string) => string;
  campaigns: () => string;
  newCampaign: (tenantId: string, listId?: string) => string;
  campaign: (tenantId: string, campaignId: string) => string;
}

const ADMIN: Paths = {
  section: (t, s) => `/admin/clientes/${t}${s ? `/${s}` : ''}`,
  importContacts: (t) => `/admin/clientes/${t}/importar`,
  campaigns: () => '/admin/disparos',
  newCampaign: (t, l) => `/admin/disparos/novo?cliente=${t}${l ? `&lista=${l}` : ''}`,
  campaign: (t, c) => `/admin/disparos/${t}/${c}`,
};

/** O cliente só vê a própria empresa: os endereços não levam o id dela. */
const CUSTOMER: Paths = {
  section: (_t, s) => `/${s || 'inicio'}`,
  importContacts: () => '/contatos/importar',
  campaigns: () => '/disparos',
  newCampaign: (_t, l) => `/disparos/novo${l ? `?lista=${l}` : ''}`,
  campaign: (_t, c) => `/disparos/${c}`,
};

/** Endereços das telas compartilhadas, conforme a área (equipe da plataforma ou cliente). */
export function usePaths(): Paths {
  const { kind } = useAuth();
  return kind === 'customer' ? CUSTOMER : ADMIN;
}

/** Empresa da tela: a do endereço (área admin) ou a empresa ativa (cliente). */
export function useScopedTenantId(): string {
  const { tenantId } = useParams();
  const { tenant } = useAuth();
  return tenantId ?? tenant?.tenantId ?? '';
}
