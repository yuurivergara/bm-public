import type { MemberRole, Role } from '@bm/shared';
import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

export interface Membership {
  tenantId: string;
  role: MemberRole;
  tenantName: string;
  approvalStatus: string;
  tenantStatus: string;
}

export interface AuthInfo {
  userId: string;
  /** Papel na plataforma (só vale para kind = 'platform'). */
  role: Role;
  sessionId: string;
  kind: 'platform' | 'customer';
  /** Empresas do usuário de cliente (vazio para a equipe da plataforma). */
  memberships: Membership[];
}

export interface RequestContext {
  userId?: string;
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthInfo;
  }
}

export function contextFromRequest(req: FastifyRequest): RequestContext {
  return {
    userId: req.auth?.userId,
    ip: req.ip,
    userAgent: req.headers['user-agent'],
    requestId: String(req.id),
  };
}

/** Injeta o contexto (operador, IP, user-agent) usado em auditoria. */
export const Ctx = createParamDecorator((_: unknown, exec: ExecutionContext): RequestContext => {
  return contextFromRequest(exec.switchToHttp().getRequest<FastifyRequest>());
});

/** Injeta o operador autenticado. */
export const CurrentUser = createParamDecorator((_: unknown, exec: ExecutionContext) => {
  return exec.switchToHttp().getRequest<FastifyRequest>().auth;
});
