import { createHash, randomBytes } from 'node:crypto';
import {
  type DbHandle,
  onboardingLinks,
  orm,
  phoneNumbers,
  tenants,
  whatsappAccounts,
  withTenant,
} from '@bm/db';
import type { MetaClient } from '@bm/meta-client';
import { HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AssetsService, toAppError } from '../assets/assets.service';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from '../core/audit.service';
import { DB, META_CLIENT } from '../core/tokens';
import { NumbersService } from '../numbers/numbers.service';

const { and, desc, eq } = orm;

/** Escopos que o token do cliente precisa ter para a plataforma operar a WABA (docs/10 §13). */
export const REQUIRED_SCOPES = ['whatsapp_business_management', 'whatsapp_business_messaging'];

export interface CompleteInput {
  /** Código do FB.login (vale 5 min). Nunca logado nem gravado. */
  code: string;
  /** IDs do evento FINISH da sessão (vêm do navegador: conferidos no token antes de usar). */
  businessId?: string;
  wabaId?: string;
  phoneNumberId?: string;
}

export interface SessionEventInput {
  event: 'CANCEL' | 'ERROR';
  currentStep?: string;
  errorCode?: number;
  errorMessage?: string;
  sessionId?: string;
}

export type LinkStatus = 'pending' | 'completed' | 'revoked' | 'expired';

const hashToken = (token: string) => createHash('sha256').update(token).digest();

/**
 * Onboarding pelo Embedded Signup (S7, Tech Provider): links de conexão de uso único, a página
 * pública /connect/:token e a conclusão do fluxo (troca do código → token de negócio, cadastro de
 * ativos, assinatura de webhooks e registro do número). Fluxo oficial: docs/10 §13.
 */
@Injectable()
export class OnboardingService {
  private readonly logger = new Logger('OnboardingService');

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(META_CLIENT) private readonly meta: MetaClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly assets: AssetsService,
    private readonly numbers: NumbersService,
    private readonly audit: AuditService,
  ) {}

  /** O Embedded Signup só funciona com o app (ID + secret) e a configuração do FBL4B definidos. */
  get enabled(): boolean {
    return !!(
      this.config.META_APP_ID &&
      this.config.META_APP_SECRET &&
      this.config.META_ES_CONFIG_ID
    );
  }

  // ------------------------------------------------------------------ operador

  /** Gera um link de uso único. O token só aparece aqui (o banco guarda o hash). */
  async createLink(tenantId: string, baseUrl: string, ctx: RequestContext) {
    if (!this.enabled) {
      throw new AppError(
        HttpStatus.CONFLICT,
        'embedded_signup_not_configured',
        'Conexão pelo Facebook ainda não configurada na plataforma (META_APP_ID, META_APP_SECRET e META_ES_CONFIG_ID)',
      );
    }
    const tenant = await this.requireTenant(tenantId);
    if (tenant.status === 'offboarded') {
      throw new AppError(HttpStatus.CONFLICT, 'tenant_offboarded', 'Cliente desligado');
    }
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + this.config.ONBOARDING_LINK_TTL_HOURS * 3600_000);
    const link = await this.handle.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(onboardingLinks)
        .values({ tenantId, tokenHash: hashToken(token), expiresAt, createdBy: ctx.userId ?? null })
        .returning({ id: onboardingLinks.id, createdAt: onboardingLinks.createdAt });
      if (!row) throw new Error('falha ao gravar link');
      await this.audit.record(
        ctx,
        {
          action: 'onboarding.link.create',
          entityType: 'onboarding_link',
          entityId: row.id,
          tenantId,
          after: { expiresAt: expiresAt.toISOString() },
        },
        tx,
      );
      return row;
    });
    const url = `${(this.config.PUBLIC_BASE_URL ?? baseUrl).replace(/\/+$/, '')}/app/connect/${token}`;
    return { id: link.id, url, status: 'pending' as const, expiresAt, createdAt: link.createdAt };
  }

  async listLinks(tenantId: string) {
    await this.requireTenant(tenantId);
    const rows = await this.handle.db
      .select({
        id: onboardingLinks.id,
        status: onboardingLinks.status,
        expiresAt: onboardingLinks.expiresAt,
        completedAt: onboardingLinks.completedAt,
        createdAt: onboardingLinks.createdAt,
      })
      .from(onboardingLinks)
      .where(eq(onboardingLinks.tenantId, tenantId))
      .orderBy(desc(onboardingLinks.createdAt))
      .limit(20);
    const now = Date.now();
    return {
      enabled: this.enabled,
      links: rows.map((r) => ({
        ...r,
        status: (r.status === 'pending' && r.expiresAt.getTime() <= now
          ? 'expired'
          : r.status) as LinkStatus,
      })),
    };
  }

  async revokeLink(tenantId: string, linkId: string, ctx: RequestContext) {
    await this.handle.db.transaction(async (tx) => {
      const [row] = await tx
        .update(onboardingLinks)
        .set({ status: 'revoked', updatedAt: new Date() })
        .where(
          and(
            eq(onboardingLinks.id, linkId),
            eq(onboardingLinks.tenantId, tenantId),
            eq(onboardingLinks.status, 'pending'),
          ),
        )
        .returning({ id: onboardingLinks.id });
      if (!row) throw new NotFoundException('Link não encontrado ou já usado');
      await this.audit.record(
        ctx,
        {
          action: 'onboarding.link.revoke',
          entityType: 'onboarding_link',
          entityId: linkId,
          tenantId,
        },
        tx,
      );
    });
    return this.listLinks(tenantId);
  }

  // ------------------------------------------------------------------ página pública

  /** Dados que a página /connect/:token precisa para abrir o Embedded Signup. */
  async publicInfo(token: string) {
    const { tenantName } = await this.resolve(token);
    return {
      tenantName,
      appId: this.config.META_APP_ID,
      configId: this.config.META_ES_CONFIG_ID,
      graphVersion: this.config.META_GRAPH_VERSION,
    };
  }

  /** Registra cancelamento/erro do fluxo (evento da sessão) para o operador entender o que houve. */
  async recordEvent(token: string, input: SessionEventInput, ctx: RequestContext) {
    const link = await this.resolve(token);
    await this.audit.record(ctx, {
      action: input.event === 'CANCEL' ? 'onboarding.cancelled' : 'onboarding.error',
      entityType: 'onboarding_link',
      entityId: link.id,
      tenantId: link.tenantId,
      after: {
        currentStep: input.currentStep ?? null,
        errorCode: input.errorCode ?? null,
        errorMessage: input.errorMessage?.slice(0, 300) ?? null,
        sessionId: input.sessionId ?? null,
      },
    });
    return { ok: true };
  }

  /**
   * Conclui o Embedded Signup: troca o código pelo token de negócio, confere no token (debug_token)
   * que ele alcança a WABA e tem os escopos necessários, cadastra os ativos (assina os webhooks da
   * WABA) e registra o número na Cloud API. O link só é consumido se o cadastro der certo.
   */
  async complete(token: string, input: CompleteInput, ctx: RequestContext) {
    const link = await this.resolve(token);
    const tenantId = link.tenantId;
    const audited: RequestContext = { ...ctx, userId: undefined };

    let accessToken: string;
    try {
      accessToken = (await this.meta.exchangeCode(input.code)).access_token;
    } catch (err) {
      await this.failure(link, audited, 'code_exchange', err);
      throw this.toPublicError(
        err,
        'Não foi possível validar a autorização na Meta. Tente de novo.',
      );
    }

    // O navegador informa os IDs; só usamos o que o token realmente alcança.
    let wabaId: string;
    try {
      wabaId = await this.checkToken(accessToken, input.wabaId);
    } catch (err) {
      await this.failure(link, audited, 'token_check', err);
      throw err instanceof AppError
        ? err
        : this.toPublicError(err, 'Falha ao conferir a autorização');
    }
    if (!input.businessId) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'business_not_identified',
        'Não recebemos o portfólio da empresa do fluxo da Meta. Refaça a conexão.',
      );
    }

    try {
      await this.assets.connect(
        tenantId,
        {
          businessId: input.businessId,
          wabaId,
          accessToken,
          method: 'embedded_signup',
          subscribeWebhooks: true,
        },
        audited,
      );
    } catch (err) {
      await this.failure(link, audited, 'assets', err);
      throw err;
    }

    const number = await this.registerNumber(tenantId, wabaId, input.phoneNumberId, audited);

    await this.handle.db.transaction(async (tx) => {
      const now = new Date();
      await tx
        .update(onboardingLinks)
        .set({ status: 'completed', completedAt: now, updatedAt: now })
        .where(and(eq(onboardingLinks.id, link.id), eq(onboardingLinks.status, 'pending')));
      await this.audit.record(
        audited,
        {
          action: 'onboarding.completed',
          entityType: 'onboarding_link',
          entityId: link.id,
          tenantId,
          after: {
            businessId: input.businessId,
            wabaId,
            phoneNumberId: input.phoneNumberId ?? null,
            numberRegistered: number.registered,
            numberError: number.error ?? null,
          },
        },
        tx,
      );
    });
    return { status: 'connected' as const, tenantName: link.tenantName, number };
  }

  // ------------------------------------------------------------------ internos

  /** Link válido (pendente e no prazo). Mensagem genérica para não revelar se o token existe. */
  private async resolve(token: string) {
    const invalid = () =>
      new AppError(HttpStatus.GONE, 'link_invalid', 'Link inválido, expirado ou já utilizado');
    if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw invalid();
    const [row] = await this.handle.db
      .select({
        id: onboardingLinks.id,
        tenantId: onboardingLinks.tenantId,
        status: onboardingLinks.status,
        expiresAt: onboardingLinks.expiresAt,
        tenantName: tenants.name,
        tenantStatus: tenants.status,
      })
      .from(onboardingLinks)
      .innerJoin(tenants, eq(tenants.id, onboardingLinks.tenantId))
      .where(eq(onboardingLinks.tokenHash, hashToken(token)))
      .limit(1);
    if (
      row?.status !== 'pending' ||
      row.expiresAt.getTime() <= Date.now() ||
      row.tenantStatus === 'offboarded'
    ) {
      throw invalid();
    }
    if (!this.enabled) {
      throw new AppError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'embedded_signup_not_configured',
        'Conexão temporariamente indisponível',
      );
    }
    return row;
  }

  /**
   * Confere o token de negócio: válido, com os escopos exigidos, e qual WABA ele alcança
   * (granular_scopes.target_ids de whatsapp_business_management, docs/10 §4.7).
   */
  private async checkToken(accessToken: string, claimedWabaId?: string): Promise<string> {
    const info = await this.meta.debugToken(accessToken);
    if (!info.is_valid) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'meta_token_invalid',
        'A autorização recebida da Meta não é válida',
      );
    }
    const scopes = new Set(info.scopes ?? []);
    const missing = REQUIRED_SCOPES.filter((s) => !scopes.has(s));
    if (missing.length) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'meta_missing_permissions',
        'A autorização não inclui todas as permissões do WhatsApp. Refaça a conexão aceitando todas.',
        { missing },
      );
    }
    const targets =
      info.granular_scopes?.find((g) => g.scope === 'whatsapp_business_management')?.target_ids ??
      [];
    if (claimedWabaId) {
      // Sem target_ids a Meta não restringiu por ativo; a leitura da WABA com o token confirma o acesso.
      if (targets.length && !targets.includes(claimedWabaId)) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'waba_not_authorized',
          'A conta do WhatsApp informada não foi autorizada no fluxo',
        );
      }
      return claimedWabaId;
    }
    if (targets.length === 1 && targets[0]) return targets[0];
    throw new AppError(
      HttpStatus.UNPROCESSABLE_ENTITY,
      'waba_not_identified',
      'Não conseguimos identificar a conta do WhatsApp escolhida. Refaça a conexão.',
    );
  }

  /**
   * O Embedded Signup já adiciona e verifica o número (passos 1–3, docs/10 §10); falta o register
   * com o PIN. Falha aqui não desfaz a conexão: o operador repete o registro na aba Número.
   */
  private async registerNumber(
    tenantId: string,
    wabaId: string,
    phoneNumberId: string | undefined,
    ctx: RequestContext,
  ): Promise<{ registered: boolean; phoneId?: string; error?: string }> {
    if (!phoneNumberId) return { registered: false, error: 'no_phone_number' };
    const phone = await withTenant(this.handle.db, tenantId, async (tx) => {
      const [p] = await tx
        .select({
          id: phoneNumbers.id,
          registrationStatus: phoneNumbers.registrationStatus,
          codeVerificationStatus: phoneNumbers.codeVerificationStatus,
          metaStatus: phoneNumbers.metaStatus,
        })
        .from(phoneNumbers)
        .innerJoin(whatsappAccounts, eq(whatsappAccounts.id, phoneNumbers.wabaId))
        .where(
          and(
            eq(phoneNumbers.metaPhoneNumberId, phoneNumberId),
            eq(whatsappAccounts.metaWabaId, wabaId),
          ),
        )
        .limit(1);
      if (p && !p.registrationStatus) {
        await tx
          .update(phoneNumbers)
          .set({ registrationStatus: 'code_verified', updatedAt: new Date() })
          .where(eq(phoneNumbers.id, p.id));
      }
      return p;
    });
    if (!phone) return { registered: false, error: 'phone_not_in_waba' };
    if (phone.metaStatus === 'CONNECTED' && phone.registrationStatus === 'registered') {
      return { registered: true, phoneId: phone.id };
    }
    try {
      await this.numbers.register(tenantId, phone.id, ctx);
      return { registered: true, phoneId: phone.id };
    } catch (err) {
      const code = err instanceof AppError ? err.code : 'register_failed';
      this.logger.warn(`registro do número após Embedded Signup falhou: ${code}`);
      return { registered: false, phoneId: phone.id, error: code };
    }
  }

  private async failure(
    link: { id: string; tenantId: string },
    ctx: RequestContext,
    stage: string,
    err: unknown,
  ) {
    const code = err instanceof AppError ? err.code : (err as { code?: unknown })?.code;
    await this.audit.record(ctx, {
      action: 'onboarding.failed',
      entityType: 'onboarding_link',
      entityId: link.id,
      tenantId: link.tenantId,
      after: { stage, code: code ?? null },
    });
  }

  private toPublicError(err: unknown, message: string): AppError {
    if (err instanceof AppError) return err;
    try {
      const appErr = toAppError(err);
      return new AppError(appErr.getStatus(), appErr.code, message, appErr.details);
    } catch {
      return new AppError(HttpStatus.BAD_GATEWAY, 'meta_error', message);
    }
  }

  private async requireTenant(tenantId: string) {
    const [tenant] = await this.handle.db
      .select({ id: tenants.id, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1);
    if (!tenant) throw new NotFoundException('Cliente não encontrado');
    return tenant;
  }
}
