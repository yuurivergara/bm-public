import { can, canMember, type Permission, PLATFORM_ONLY } from '@bm/shared';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyRequest } from 'fastify';
import type { AuthInfo } from '../common/request-context';
import { CUSTOMER_ALLOWED, IS_PUBLIC, PERMISSION, TENANT_PARAM } from './decorators';
import { SESSION_COOKIE, SessionService } from './session.service';

/**
 * Guard global: toda rota exige sessão válida, exceto as marcadas com @Public().
 *
 * Equipe da plataforma: aplica a permissão declarada com @RequirePermission() (matriz RBAC).
 * Usuário de cliente (D-17): só acessa rotas da própria empresa (parâmetro :tenantId, ou o
 * declarado com @TenantParam) e as marcadas com @CustomerAllowed(); nunca recebe as permissões
 * exclusivas da plataforma; o papel na empresa (tenant_members) decide o resto.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = context.switchToHttp().getRequest<FastifyRequest>();
    // Token aleatório de 256 bits; o banco guarda apenas o hash.
    const token = req.cookies?.[SESSION_COOKIE];
    if (!token) throw new UnauthorizedException('Sessão ausente');

    const auth = await this.sessions.resolve(token);
    if (!auth) throw new UnauthorizedException('Sessão expirada ou inválida');
    req.auth = auth;

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      PERMISSION,
      targets,
    );
    if (auth.kind === 'customer') return this.checkCustomer(auth, req, targets, permission);
    if (permission && !can(auth.role, permission)) {
      throw new ForbiddenException('Permissão insuficiente');
    }
    return true;
  }

  private checkCustomer(
    auth: AuthInfo,
    req: FastifyRequest,
    targets: Parameters<Reflector['getAllAndOverride']>[1],
    permission: Permission | undefined,
  ): boolean {
    if (permission && PLATFORM_ONLY.has(permission)) {
      throw new ForbiddenException('Permissão insuficiente');
    }
    const paramName = this.reflector.getAllAndOverride<string>(TENANT_PARAM, targets) ?? 'tenantId';
    const tenantId = (req.params as Record<string, string> | undefined)?.[paramName];
    if (!tenantId) {
      if (this.reflector.getAllAndOverride<boolean>(CUSTOMER_ALLOWED, targets)) return true;
      throw new ForbiddenException('Permissão insuficiente');
    }
    const membership = auth.memberships.find((m) => m.tenantId === tenantId);
    if (!membership) throw new ForbiddenException('Permissão insuficiente');
    if (permission && !canMember(membership.role, permission)) {
      throw new ForbiddenException('Permissão insuficiente');
    }
    return true;
  }
}
