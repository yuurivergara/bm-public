import type { Permission } from '@bm/shared';
import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'bm:isPublic';
export const PERMISSION = 'bm:permission';

/** Rota sem sessão (login, health). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Exige uma permissão da matriz RBAC (packages/shared/src/rbac.ts). */
export const RequirePermission = (permission: Permission) => SetMetadata(PERMISSION, permission);

export const CUSTOMER_ALLOWED = 'bm:customerAllowed';
export const TENANT_PARAM = 'bm:tenantParam';

/**
 * Rota sem :tenantId que um usuário de cliente pode chamar (ex.: /auth/me). Sem isso, toda rota
 * global (lista de clientes, estoque de números, usuários...) é negada para clientes.
 */
export const CustomerAllowed = () => SetMetadata(CUSTOMER_ALLOWED, true);

/** Nome do parâmetro de rota que identifica a empresa (padrão: tenantId). */
export const TenantParam = (name: string) => SetMetadata(TENANT_PARAM, name);
