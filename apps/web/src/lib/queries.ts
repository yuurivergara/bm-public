/** Consultas compartilhadas (TanStack Query). Chaves estáveis para invalidar depois de ações. */
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from './api';
import type {
  Assets,
  BillingSummary,
  Campaign,
  Capacity,
  CompanyProfile,
  ContactImport,
  ContactList,
  Conversation,
  ConversationFilter,
  InboxMessage,
  InboxSummary,
  LedgerEntry,
  OnboardingLinks,
  Page,
  PhoneHealth,
  Project,
  QuickReply,
  Suppression,
  Template,
  Tenant,
  TenantNumber,
} from './types';

export const keys = {
  tenants: (q?: string) => ['tenants', q ?? ''] as const,
  allTenants: ['tenants', '__all'] as const,
  tenant: (id: string) => ['tenant', id] as const,
  assets: (id: string) => ['assets', id] as const,
  templates: (id: string) => ['templates', id] as const,
  lists: (id: string) => ['lists', id] as const,
  imports: (id: string) => ['imports', id] as const,
  suppressions: (id: string) => ['suppressions', id] as const,
  tenantNumber: (id: string) => ['tenant-number', id] as const,
  campaigns: (id: string) => ['campaigns', id] as const,
  campaign: (tid: string, cid: string) => ['campaign', tid, cid] as const,
  recipients: (tid: string, cid: string, status: string) =>
    ['recipients', tid, cid, status] as const,
  capacity: (id: string) => ['capacity', id] as const,
  phoneHealth: (id: string) => ['phone-health', id] as const,
  report: (tid: string, cid: string) => ['campaign-report', tid, cid] as const,
  onboardingLinks: (id: string) => ['onboarding-links', id] as const,
};

const t = (id: string) => `/tenants/${encodeURIComponent(id)}`;

/** Todos os clientes (até 1.000), para seletores e para a visão geral de disparos. */
export async function fetchAllTenants(): Promise<Tenant[]> {
  const out: Tenant[] = [];
  let cursor: string | null | undefined;
  for (let i = 0; i < 10; i++) {
    const page = await api.get<Page<Tenant>>('/tenants', { limit: 100, cursor });
    out.push(...page.data);
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return out;
}

export const useAllTenants = (enabled = true) =>
  useQuery({ queryKey: keys.allTenants, queryFn: fetchAllTenants, enabled });

export const useTenant = (id: string) =>
  useQuery({ queryKey: keys.tenant(id), queryFn: () => api.get<Tenant>(t(id)) });

/** Links de conexão; com link pendente, consulta a cada 10 s para ver quando o cliente concluir. */
export const useOnboardingLinks = (id: string, enabled = true) =>
  useQuery({
    queryKey: keys.onboardingLinks(id),
    queryFn: () => api.get<OnboardingLinks>(`${t(id)}/onboarding-links`),
    enabled,
    refetchInterval: (q) =>
      q.state.data?.links.some((l) => l.status === 'pending') ? 10_000 : false,
  });

export const useAssets = (id: string, enabled = true) =>
  useQuery({
    queryKey: keys.assets(id),
    queryFn: () => api.get<Assets>(`${t(id)}/assets`),
    enabled,
  });

export const useTemplates = (id: string, enabled = true) =>
  useQuery({
    queryKey: keys.templates(id),
    queryFn: () => api.get<{ data: Template[] }>(`${t(id)}/templates`).then((r) => r.data),
    enabled,
  });

export const useLists = (id: string, enabled = true) =>
  useQuery({
    queryKey: keys.lists(id),
    queryFn: () => api.get<{ data: ContactList[] }>(`${t(id)}/lists`).then((r) => r.data),
    enabled,
  });

export const useImports = (id: string) =>
  useQuery({
    queryKey: keys.imports(id),
    queryFn: () => api.get<{ data: ContactImport[] }>(`${t(id)}/imports`).then((r) => r.data),
  });

export const useSuppressions = (id: string) =>
  useQuery({
    queryKey: keys.suppressions(id),
    queryFn: () => api.get<{ total: number; data: Suppression[] }>(`${t(id)}/suppressions`),
  });

/** Enquanto a plataforma espera/atende a ligação da Meta (Twilio), consulta a cada 3 s. */
const LISTENING = ['waiting', 'listening', 'captured'];
export const useTenantNumber = (id: string) =>
  useQuery({
    queryKey: keys.tenantNumber(id),
    queryFn: () => api.get<TenantNumber>(`${t(id)}/number`),
    refetchInterval: (q) => {
      const cr = q.state.data?.codeRequest;
      return cr && LISTENING.includes(cr.status) && new Date(cr.expiresAt) > new Date()
        ? 3000
        : false;
    },
  });

export const fetchCampaigns = (id: string) =>
  api.get<{ data: Campaign[] }>(`${t(id)}/campaigns`).then((r) => r.data);

export const useCampaigns = (id: string) =>
  useQuery({ queryKey: keys.campaigns(id), queryFn: () => fetchCampaigns(id) });

export const useCapacity = (id: string, enabled = true) =>
  useQuery({
    queryKey: keys.capacity(id),
    queryFn: () => api.get<Capacity>(`${t(id)}/capacity`),
    enabled,
  });

export const usePhoneHealth = (id: string, enabled = true) =>
  useQuery({
    queryKey: keys.phoneHealth(id),
    queryFn: () =>
      api.get<{ data: PhoneHealth[] }>(`${t(id)}/phone-numbers/health`).then((r) => r.data),
    enabled,
  });

export const tenantPath = t;

/** Números de WhatsApp conectados de um cliente (de todas as contas). */
export function connectedPhones(assets: Assets | undefined) {
  return (assets?.portfolios ?? []).flatMap((p) =>
    p.wabas.flatMap((w) => w.phoneNumbers.map((n) => ({ ...n, waba: w, portfolio: p }))),
  );
}

export function allWabas(assets: Assets | undefined) {
  return (assets?.portfolios ?? []).flatMap((p) => p.wabas.map((w) => ({ ...w, portfolio: p })));
}

// ------------------------------------------------------------------ área do cliente

export const customerKeys = {
  profile: (id: string) => ['profile', id] as const,
  billing: (id: string) => ['billing', id] as const,
  ledger: (id: string) => ['ledger', id] as const,
  projects: (id: string) => ['projects', id] as const,
};

export const useProfile = (id: string) =>
  useQuery({
    queryKey: customerKeys.profile(id),
    queryFn: () => api.get<CompanyProfile>(`${t(id)}/profile`),
    enabled: !!id,
  });

export const useBilling = (id: string) =>
  useQuery({
    queryKey: customerKeys.billing(id),
    queryFn: () => api.get<BillingSummary>(`${t(id)}/billing`),
    enabled: !!id,
  });

export const useLedger = (id: string) =>
  useQuery({
    queryKey: customerKeys.ledger(id),
    queryFn: () => api.get<{ data: LedgerEntry[] }>(`${t(id)}/wallet/ledger`).then((r) => r.data),
    enabled: !!id,
  });

export const useProjects = (id: string) =>
  useQuery({
    queryKey: customerKeys.projects(id),
    queryFn: () => api.get<{ data: Project[] }>(`${t(id)}/projects`).then((r) => r.data),
    enabled: !!id,
  });

// ------------------------------------------------------------------ caixa de entrada (F2)

export const inboxKeys = {
  all: (id: string) => ['inbox', id] as const,
  conversations: (id: string, filter: string, q: string, phone: string) =>
    ['inbox', id, 'conversations', filter, q, phone] as const,
  conversation: (id: string, cid: string) => ['inbox', id, 'conversation', cid] as const,
  messages: (id: string, cid: string) => ['inbox', id, 'messages', cid] as const,
  summary: (id: string) => ['inbox', id, 'summary'] as const,
  quickReplies: (id: string) => ['inbox', id, 'quick-replies'] as const,
};

export const useConversations = (
  id: string,
  opts: { filter: ConversationFilter; q: string; phoneNumberId: string },
) =>
  useInfiniteQuery({
    queryKey: inboxKeys.conversations(id, opts.filter, opts.q, opts.phoneNumberId),
    queryFn: ({ pageParam }) =>
      api.get<{ data: Conversation[]; next: string | null }>(`${t(id)}/inbox/conversations`, {
        filter: opts.filter,
        q: opts.q || undefined,
        phoneNumberId: opts.phoneNumberId || undefined,
        before: pageParam || undefined,
      }),
    initialPageParam: '',
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: !!id,
  });

export const useConversation = (id: string, cid: string) =>
  useQuery({
    queryKey: inboxKeys.conversation(id, cid),
    queryFn: () => api.get<Conversation>(`${t(id)}/inbox/conversations/${cid}`),
    enabled: !!id && !!cid,
  });

export const useInboxMessages = (id: string, cid: string) =>
  useInfiniteQuery({
    queryKey: inboxKeys.messages(id, cid),
    queryFn: ({ pageParam }) =>
      api.get<{ data: InboxMessage[]; next: string | null }>(
        `${t(id)}/inbox/conversations/${cid}/messages`,
        { before: pageParam || undefined },
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.next ?? undefined,
    enabled: !!id && !!cid,
  });

export const useInboxSummary = (id: string, enabled = true) =>
  useQuery({
    queryKey: inboxKeys.summary(id),
    queryFn: () => api.get<InboxSummary>(`${t(id)}/inbox/summary`),
    enabled: !!id && enabled,
    refetchInterval: 60_000,
  });

export const useQuickReplies = (id: string) =>
  useQuery({
    queryKey: inboxKeys.quickReplies(id),
    queryFn: () =>
      api.get<{ data: QuickReply[] }>(`${t(id)}/inbox/quick-replies`).then((r) => r.data),
    enabled: !!id,
  });
