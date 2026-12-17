export const ROLES = ['owner', 'operator', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/**
 * Matriz de permissões (PRD FR-AUTH-03). Novas permissões entram aqui e são verificadas
 * pelo guard da API com o decorator @RequirePermission().
 */
export const PERMISSIONS = {
  'tenants.read': ['owner', 'operator', 'viewer'],
  'tenants.write': ['owner', 'operator'],
  'tenants.settings.write': ['owner'],
  'tenants.delete_data': ['owner'],
  'users.manage': ['owner'],
  'audit.read': ['owner'],
  'costs.read': ['owner'],
  'assets.read': ['owner', 'operator', 'viewer'],
  'assets.write': ['owner', 'operator'],
  'numbers.read': ['owner', 'operator', 'viewer'],
  'numbers.assign': ['owner', 'operator'],
  'numbers.register': ['owner', 'operator'],
  'numbers.manage': ['owner'],
  'templates.read': ['owner', 'operator', 'viewer'],
  'templates.write': ['owner', 'operator'],
  'templates.delete': ['owner'],
  'contacts.read': ['owner', 'operator', 'viewer'],
  'contacts.import': ['owner', 'operator'],
  'contacts.suppress': ['owner', 'operator'],
  'campaigns.read': ['owner', 'operator', 'viewer'],
  'campaigns.write': ['owner', 'operator'],
  'secrets.manage': ['owner'],
  'billing.read': ['owner', 'operator', 'viewer'],
  'company.write': ['owner', 'operator'],
  'projects.write': ['owner', 'operator'],
  'platform.approvals': ['owner', 'operator'],
  'platform.billing': ['owner'],
  // F2 caixa de entrada: ler, responder (texto, mídia, modelo, notas, atribuir a si, fechar) e
  // gerenciar (respostas rápidas, atribuir a outra pessoa)
  'inbox.read': ['owner', 'operator', 'viewer'],
  'inbox.reply': ['owner', 'operator'],
  'inbox.manage': ['owner', 'operator'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

/** Papéis de um usuário de cliente dentro da empresa (tenant_members.role). */
export const MEMBER_ROLES = ['owner', 'admin', 'agent', 'viewer'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

/**
 * Permissões que só a equipe da plataforma tem: estoque e provedores de números, usuários da
 * plataforma, auditoria, custos, configurações internas da empresa, aprovação e cobrança.
 * Um usuário de cliente nunca as recebe, qualquer que seja o papel dele.
 */
export const PLATFORM_ONLY: ReadonlySet<Permission> = new Set<Permission>([
  'tenants.write',
  'tenants.settings.write',
  'tenants.delete_data',
  'users.manage',
  'audit.read',
  'costs.read',
  'numbers.assign',
  'numbers.manage',
  'secrets.manage',
  'platform.approvals',
  'platform.billing',
]);

const AGENT_EXTRA: ReadonlySet<Permission> = new Set<Permission>(['inbox.reply']);

// O dono da empresa tem tudo da empresa (ex.: excluir modelos); o que é da plataforma fica de fora
// pelo PLATFORM_ONLY.
const MEMBER_AS: Record<MemberRole, Role> = {
  owner: 'owner',
  admin: 'operator',
  agent: 'viewer',
  viewer: 'viewer',
};

/** Permissão de um membro de cliente na própria empresa (sem as exclusivas da plataforma). */
export function canMember(role: MemberRole, permission: Permission): boolean {
  if (PLATFORM_ONLY.has(permission)) return false;
  // atendente: lê como o leitor e também responde na caixa de entrada
  if (role === 'agent' && AGENT_EXTRA.has(permission)) return true;
  return can(MEMBER_AS[role], permission);
}
