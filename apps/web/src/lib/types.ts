/** Formatos das respostas da API (apps/api). Datas chegam como string ISO. */
import type { Permission, Role } from '@bm/shared';

export type { Permission, Role };

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  lastLoginAt?: string | null;
}

export type ApprovalStatus = 'draft' | 'submitted' | 'approved' | 'rejected';
export type MemberRole = 'owner' | 'admin' | 'agent' | 'viewer';

/** Empresa de um usuário de cliente (com as permissões dele nela). */
export interface Membership {
  tenantId: string;
  role: MemberRole;
  tenantName: string;
  approvalStatus: ApprovalStatus;
  tenantStatus: TenantStatus;
  permissions: Permission[];
}

export interface Me {
  user: User;
  kind: 'platform' | 'customer';
  /** Permissões da equipe da plataforma (vazio para cliente: veja memberships). */
  permissions: Permission[];
  memberships: Membership[];
}

export interface LoginResponse {
  challengeToken: string;
  totpEnrolled: boolean;
  otpauthUri?: string;
}

export type TenantStatus = 'onboarding' | 'active' | 'paused' | 'offboarded';

export interface Tenant {
  id: string;
  name: string;
  legalName: string | null;
  cnpj: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  status: TenantStatus;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Page<T> {
  data: T[];
  nextCursor?: string | null;
}

// ------------------------------------------------------------------ ativos Meta

export interface PhoneNumber {
  id: string;
  wabaId: string;
  metaPhoneNumberId: string;
  phoneE164: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  nameStatus: string | null;
  qualityRating: string | null;
  messagingLimitTier: string | null;
  throughputLevel: string | null;
  status: 'pending' | 'connected' | 'flagged' | 'restricted' | 'disconnected';
  registrationStatus: string | null;
}

export interface Waba {
  id: string;
  metaWabaId: string;
  name: string | null;
  accountReviewStatus: string | null;
  webhooksSubscribed: boolean;
  status: string;
  connectionId: string | null;
  /** conexão reserva (f1-10): assume sozinha se a principal cair */
  standbyConnectionId: string | null;
  phoneNumbers: PhoneNumber[];
}

export interface Portfolio {
  id: string;
  metaBusinessId: string;
  name: string | null;
  verificationStatus: string | null;
  messagingLimitTier: string | null;
  messagingLimitValue: number | null;
  wabas: Waba[];
}

export interface Connection {
  id: string;
  method: string;
  tokenLast4: string;
  /** app próprio do cliente (App Secret guardado) */
  ownApp?: boolean;
  metaAppId?: string | null;
  status: 'active' | 'broken' | 'revoked';
  lastValidatedAt: string | null;
  createdAt: string;
}

// ------------------------------------------------------------------ conexão pelo Facebook (S7)

export type OnboardingLinkStatus = 'pending' | 'completed' | 'revoked' | 'expired';

export interface OnboardingLink {
  id: string;
  status: OnboardingLinkStatus;
  expiresAt: string;
  completedAt: string | null;
  createdAt: string;
  /** só na criação: o token não fica guardado */
  url?: string;
}

export interface OnboardingLinks {
  /** false = app da Meta / configuração do Embedded Signup ainda não definidos no servidor */
  enabled: boolean;
  links: OnboardingLink[];
}

/** GET /connect/:token (página pública) */
export interface ConnectInfo {
  tenantName: string;
  appId: string;
  configId: string;
  graphVersion: string;
}

export interface ConnectResult {
  status: 'connected';
  tenantName: string;
  number: { registered: boolean; phoneId?: string; error?: string };
}

export interface Assets {
  connections: Connection[];
  portfolios: Portfolio[];
  syncErrors?: { wabaId: string; code: string; message: string }[];
}

// ------------------------------------------------------------------ templates

export interface TemplateComponent {
  type: string;
  format?: string;
  text?: string;
  buttons?: { type: string; text: string; url?: string }[];
  example?: unknown;
}

export interface Template {
  id: string;
  projectId?: string | null;
  wabaId: string;
  metaTemplateId: string | null;
  name: string;
  language: string;
  category: string | null;
  status: string;
  qualityScore: string | null;
  rejectionReason: string | null;
  components: TemplateComponent[];
  createdAt: string;
  updatedAt: string;
}

// ------------------------------------------------------------------ contatos

export type ImportStatus =
  | 'uploaded'
  | 'parsing'
  | 'preview'
  | 'confirming'
  | 'confirmed'
  | 'failed'
  | 'cancelled';

export interface ContactImport {
  id: string;
  originalFilename: string;
  fileFormat: 'csv' | 'txt' | 'xlsx';
  status: ImportStatus;
  listName: string;
  rowCount: number | null;
  validCount: number | null;
  invalidCount: number | null;
  duplicateCount: number | null;
  suppressedCount: number | null;
  existingCount: number | null;
  errorSample: { row: number; reason: string }[] | null;
  error: string | null;
  listId: string | null;
  columns?: string[];
  createdAt: string;
  finishedAt: string | null;
}

export interface ContactList {
  id: string;
  projectId?: string | null;
  importId: string | null;
  name: string;
  size: number;
  createdAt: string;
}

export interface ListMember {
  id: string;
  phoneMasked: string;
  name: string | null;
  attributes: Record<string, string>;
  invalidAt: string | null;
}

export interface Suppression {
  phoneMasked: string;
  reason: string;
  createdAt: string;
}

// ------------------------------------------------------------------ números

export interface NumberProvider {
  id: string;
  name: string;
  apiKind: 'manual' | 'sms_webhook' | 'voice_transcription' | 'twilio';
  createdAt: string;
}

export type InventoryStatus = 'available' | 'verifying' | 'active' | 'quarantine' | 'cancelled';

export interface InventoryNumber {
  id: string;
  providerId: string;
  phoneE164: string;
  monthlyCostBrl: number;
  status: InventoryStatus;
  quarantineUntil: string | null;
  notes: string | null;
  acquiredAt: string;
  /** SID do número na Twilio (PN…), quando é de lá. */
  providerRef: string | null;
}

/** Número à venda na Twilio. */
export interface AvailableNumber {
  phoneNumber: string;
  locality: string | null;
  region: string | null;
  addressRequirements?: string;
  voice: boolean;
  sms: boolean;
}

export type CodeRequestStatus =
  | 'waiting'
  | 'listening'
  | 'captured'
  | 'verified'
  | 'failed'
  | 'expired';

export interface TenantNumber {
  assignment: {
    assignmentId: string;
    inventoryId: string;
    assignedAt: string;
    phoneNumberId: string | null;
    phoneE164: string | null;
    inventoryStatus: string | null;
    providerKind: NumberProvider['apiKind'] | null;
  } | null;
  phoneNumber: {
    id: string;
    metaPhoneNumberId: string;
    phoneE164: string;
    verifiedName: string | null;
    status: string;
    registrationStatus: string | null;
    registrationError: string | null;
    registeredAt: string | null;
  } | null;
  /** Ligação de código (Twilio): a plataforma atende e confirma sozinha. */
  codeRequest: {
    status: CodeRequestStatus;
    error: string | null;
    expiresAt: string;
    updatedAt: string;
  } | null;
  /** D-24: todos os números atribuídos (o detalhado acima é o em ativação ou o recém-mexido) */
  numbers: {
    assignmentId: string;
    assignedAt: string;
    phoneNumberId: string | null;
    phoneE164: string;
    registrationStatus: string | null;
    status: string | null;
  }[];
  /** números em uso e o máximo do plano (null = sem limite) */
  limit: { used: number; max: number | null };
  /** D-25: mensalidade por número comprado conosco (null = sem plano) */
  priceMillis: number | null;
  stockAvailable: boolean;
}

export interface ManagedUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  status: 'active' | 'disabled';
  totpEnrolledAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
}

// ------------------------------------------------------------------ disparos (contrato do S5)

export type CampaignStatus =
  | 'draft'
  | 'scheduled'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type VariableSource = 'name' | 'attribute' | 'fixed';

export interface VariableBinding {
  source: VariableSource;
  value?: string;
}

export interface CampaignCounts {
  total: number;
  pending: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  skipped: number;
  uncertain: number;
  cancelled: number;
}

export interface Campaign {
  id: string;
  projectId?: string | null;
  name: string;
  status: CampaignStatus;
  pauseReason?: string | null;
  listId: string;
  listName: string;
  templateId: string;
  templateName: string;
  language: string;
  phoneNumberId: string;
  displayPhone: string;
  variables: Record<string, VariableBinding>;
  counts: CampaignCounts;
  createdAt: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  templateBId?: string | null;
  templateBName?: string | null;
  abSplit?: number | null;
  scheduledAt?: string | null;
  batchSize?: number | null;
  batchIntervalMinutes?: number | null;
  dailyCap?: number | null;
  windowStartHour?: number | null;
  windowEndHour?: number | null;
  messagePriceMillis?: number;
  reservedMillis?: number | string;
  chargedCount?: number;
  numbers?: CampaignNumber[];
}

/** Mídia do cabeçalho, fim do link dos botões e cupom (f1-07). */
export interface TemplateParams {
  headerMediaLink?: string;
  buttonUrl?: Record<string, VariableBinding>;
  couponCode?: string;
}

export interface CampaignNumber {
  phoneNumberId: string;
  displayPhone: string | null;
  cap: number | null;
  status: 'active' | 'paused';
  pauseReason: string | null;
  total: number;
  pending: number;
}

export interface CampaignEstimate {
  audience: number;
  priceMillis: number | null;
  costMillis: number | null;
  balanceMillis: number;
  enough: boolean;
  reason: string | null;
}

export interface Funnel {
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
}

export interface CampaignReport {
  name: string;
  funnel: Funnel & { uncertain: number; pending: number; total: number };
  rates: { delivered: number; read: number; replied: number; failed: number };
  failures: { code: number | null; message: string | null; n: number }[];
  daily: (Funnel & { day: string })[];
  byNumber: (Funnel & { phoneNumberId: string; displayPhone: string | null; pending: number })[];
  variants: (Funnel & { variant: string; template: string | null })[];
  optOuts: number;
  cost: {
    priceMillis: number;
    chargedCount: number;
    chargedMillis: number;
    reservedMillis: number;
  };
  recommendations: string[];
}

export interface Ramp {
  current: number | null;
  next: number | null;
  path: 'scaling' | 'automatic' | 'max';
  progress: number;
  target: number | null;
  steps: { text: string; done: boolean }[];
  blockers: string[];
}

export interface CapacityPortfolio {
  portfolioId: string;
  name: string | null;
  tier: string | null;
  metaLimit: number | null;
  limit: number | null;
  used24h: number;
  available: number | null;
  unique7d: number;
  unique30d: number;
  verificationStatus: string | null;
  ramp: Ramp;
}

export interface PhoneHealth {
  id: string;
  displayPhone: string | null;
  verifiedName: string | null;
  status: string | null;
  qualityRating: string | null;
  throughput: string | null;
  tier: string | null;
  portfolioLimit: number | null;
  tags: string[];
  projectId: string | null;
  wabaName: string | null;
  portfolioId: string;
  lastSentAt: string | null;
  pending: number;
  sent24h: number;
  activeCampaigns: number;
  issues: string[];
}

export type RecipientStatus =
  | 'pending'
  | 'sent'
  | 'delivered'
  | 'read'
  | 'failed'
  | 'skipped'
  | 'uncertain'
  | 'cancelled';

export interface Recipient {
  id: string;
  phoneMasked: string;
  name: string | null;
  status: RecipientStatus;
  errorCode: string | number | null;
  errorMessage: string | null;
  updatedAt: string;
}

export interface Capacity {
  /** null = limite ilimitado na Meta */
  limit: number | null;
  used24h: number;
  available: number | null;
  phoneNumbers: {
    id: string;
    displayPhone: string;
    qualityRating: string | null;
    throughput: string | number | null;
  }[];
  portfolios?: CapacityPortfolio[];
}

// ------------------------------------------------------------------ área do cliente (SaaS)

export type MonthlyVolume = 'ate-10k' | '10k-100k' | '100k-1m' | 'acima-1m';

export interface CompanyProfile {
  id: string;
  name: string;
  legalName: string | null;
  cnpj: string | null;
  website: string | null;
  segment: string | null;
  contactsOrigin: string | null;
  monthlyVolume: MonthlyVolume | null;
  contactPhone: string | null;
  approvalStatus: ApprovalStatus;
  approvalNote: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
}

export type PlanLimitKey =
  | 'numbers'
  | 'users'
  | 'contacts'
  | 'lists'
  | 'templates'
  | 'automations'
  | 'concurrentCampaigns';

export interface Plan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  priceMillis: number;
  messagePriceMillis: number;
  numberPriceMillis: number;
  aiCreditsMonthly: number;
  limits: Partial<Record<PlanLimitKey, number>>;
  public: boolean;
  active: boolean;
  sortOrder: number;
}

export interface BillingSummary {
  plan: Plan | null;
  subscription: {
    status: 'trial' | 'active' | 'past_due' | 'cancelled';
    currentPeriodEnd: string | null;
  } | null;
  walletBalanceMillis: number;
  aiCredits: number;
  usage: Record<'numbers' | 'users' | 'contacts' | 'lists' | 'templates', number>;
}

export interface LedgerEntry {
  id: string;
  kind: 'topup' | 'debit' | 'reserve' | 'release' | 'adjust';
  amountMillis: number;
  note: string | null;
  campaignId: string | null;
  createdAt: string;
}

export type ProjectItemKind = 'phone_number' | 'list' | 'template' | 'campaign';

export interface Project {
  id: string;
  name: string;
  color: string;
  createdAt: string;
  items: Record<ProjectItemKind, number>;
}

// ------------------------------------------------------------------ caixa de entrada (F2)

export interface Conversation {
  id: string;
  phoneNumber: { id: string; displayPhone: string | null; verifiedName: string | null };
  waPhone: string | null;
  waUserId: string | null;
  profileName: string | null;
  status: 'open' | 'closed';
  assignee: { id: string; name: string | null } | null;
  lastInboundAt: string | null;
  windowEndsAt: string | null;
  lastMessageAt: string;
  lastPreview: string | null;
  unreadCount: number;
}

export interface InboxMessage {
  id: string;
  direction: 'in' | 'out' | 'note';
  wamid: string | null;
  type: string;
  body: string | null;
  payload: {
    campaign?: { id: string; name: string };
    location?: { latitude: number; longitude: number; name?: string; address?: string };
    contacts?: { name?: { formatted_name?: string }; phones?: { phone?: string }[] }[];
    reaction?: { messageId?: string; emoji?: string };
    interactive?: { kind: string; id?: string; title?: string };
    template?: { id: string; name: string };
    filename?: string;
    voice?: boolean;
    [k: string]: unknown;
  };
  replyToWamid: string | null;
  status: string;
  errorCode: number | null;
  errorMessage: string | null;
  sentBy: { id: string; name: string | null } | null;
  createdAt: string;
  media: {
    id: string;
    status: 'pending' | 'stored' | 'failed' | null;
    mime: string | null;
    filename: string | null;
    size: number | null;
  } | null;
}

export interface QuickReply {
  id: string;
  shortcut: string;
  body: string;
  updatedAt: string;
}

export interface InboxSummary {
  unread: number;
  mine: number;
}

export type ConversationFilter = 'mine' | 'unassigned' | 'all' | 'closed';
