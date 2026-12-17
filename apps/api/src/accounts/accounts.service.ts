import { randomInt, timingSafeEqual } from 'node:crypto';
import {
  type DbHandle,
  emailTokens,
  orm,
  setTenantContext,
  subscriptions,
  type Tx,
  tenantMembers,
  tenantSettings,
  tenants,
  users,
} from '@bm/db';
import { encryptSecret, type KeyProvider, sha256 } from '@bm/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { generateTotpSecret, getDummyHash, hashPassword, verifyPassword } from '../auth/crypto';
import { SessionService } from '../auth/session.service';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from '../core/audit.service';
import { DB, KEY_PROVIDER } from '../core/tokens';
import { MailService, mailHtml } from '../mail/mail.service';
import { DEFAULT_WAVE_POLICY } from '../tenants/tenants.service';

const { and, desc, eq, isNull } = orm;

type Purpose = 'verify_email' | 'reset_password';

/** Validade e tentativas dos códigos de 6 dígitos enviados por e-mail. */
export const CODE_TTL_MINUTES = 15;
export const CODE_MAX_ATTEMPTS = 5;

export interface SignupInput {
  name: string;
  email: string;
  password: string;
  companyName: string;
}

const codeHash = (userId: string, code: string) => sha256(`${userId}:${code}`);
const invalidCode = () =>
  new AppError(HttpStatus.BAD_REQUEST, 'invalid_code', 'Código inválido. Confira o e-mail.');

/**
 * Cadastro self-service (D-17, D-20): conta de cliente + empresa em rascunho + membro dono +
 * assinatura de teste. Respostas iguais para e-mail novo ou existente (sem enumeração de contas).
 */
@Injectable()
export class AccountsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly sessions: SessionService,
  ) {}

  async signup(input: SignupInput, ctx: RequestContext): Promise<void> {
    const db = this.handle.db;
    const [existing] = await db.select().from(users).where(eq(users.email, input.email)).limit(1);
    if (existing) {
      // Gasta o mesmo tempo de um cadastro novo (hash de senha) para não revelar a conta.
      await hashPassword(input.password);
      if (existing.kind === 'customer' && !existing.emailVerifiedAt) {
        await this.sendCode(existing.id, existing.email, 'verify_email');
      } else {
        await this.mail.send({
          to: existing.email,
          subject: 'Você já tem uma conta na Vendra',
          text: `Alguém tentou criar uma conta com este e-mail, mas ela já existe. Para entrar, acesse ${this.config.PUBLIC_BASE_URL ?? ''}/app/entrar. Se esqueceu a senha, use "Esqueci a senha" na tela de entrada.`,
          html: mailHtml('Você já tem uma conta', [
            'Alguém tentou criar uma conta com este e-mail, mas ela já existe.',
            `Para entrar, acesse ${this.config.PUBLIC_BASE_URL ?? ''}/app/entrar. Se esqueceu a senha, use "Esqueci a senha".`,
          ]),
        });
      }
      return;
    }

    const passwordHash = await hashPassword(input.password);
    const totpSecretEnc = await encryptSecret(generateTotpSecret(), this.keys);
    const userId = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          email: input.email,
          name: input.name,
          passwordHash,
          totpSecretEnc,
          kind: 'customer',
          // papel de plataforma mínimo: o acesso do cliente vem de tenant_members
          role: 'viewer',
        })
        .onConflictDoNothing({ target: users.email })
        .returning({ id: users.id });
      if (!user) return null; // corrida com outro cadastro do mesmo e-mail
      const [tenant] = await tx
        .insert(tenants)
        .values({
          name: input.companyName,
          contactName: input.name,
          contactEmail: input.email,
          approvalStatus: 'draft',
        })
        .returning({ id: tenants.id });
      if (!tenant) throw new Error('falha ao criar empresa');
      await setTenantContext(tx, tenant.id);
      await tx
        .insert(tenantSettings)
        .values({ tenantId: tenant.id, wavePolicy: DEFAULT_WAVE_POLICY });
      await tx
        .insert(tenantMembers)
        .values({ tenantId: tenant.id, userId: user.id, role: 'owner' });
      await tx.insert(subscriptions).values({ tenantId: tenant.id, status: 'trial' });
      await this.audit.record(
        { ...ctx, userId: user.id },
        {
          action: 'account.signup',
          entityType: 'tenant',
          entityId: tenant.id,
          tenantId: tenant.id,
          after: { companyName: input.companyName, userId: user.id },
        },
        tx,
      );
      return user.id;
    });
    if (userId) await this.sendCode(userId, input.email, 'verify_email');
  }

  async resendVerification(email: string): Promise<void> {
    const [user] = await this.handle.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (user?.kind === 'customer' && !user.emailVerifiedAt) {
      await this.sendCode(user.id, user.email, 'verify_email');
    }
  }

  async verifyEmail(email: string, code: string, ctx: RequestContext): Promise<void> {
    const outcome = await this.handle.db.transaction(async (tx) => {
      const user = await this.consumeCode(tx, email, code, 'verify_email');
      if (!user) return 'wrong_code' as const;
      await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, user.id));
      await this.audit.record(
        { ...ctx, userId: user.id },
        { action: 'account.email_verified', entityType: 'user', entityId: user.id },
        tx,
      );
      return 'ok' as const;
    });
    if (outcome === 'wrong_code') throw invalidCode();
  }

  async forgotPassword(email: string): Promise<void> {
    const [user] = await this.handle.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (user?.status === 'active') await this.sendCode(user.id, user.email, 'reset_password');
  }

  async resetPassword(email: string, code: string, password: string, ctx: RequestContext) {
    const passwordHash = await hashPassword(password);
    const userId = await this.handle.db.transaction(async (tx) => {
      const user = await this.consumeCode(tx, email, code, 'reset_password');
      if (!user) return null;
      await tx
        .update(users)
        .set({
          passwordHash,
          failedLoginCount: 0,
          lockedUntil: null,
          // quem recebeu o código por e-mail provou que é dono do endereço
          emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, user.id));
      await this.audit.record(
        { ...ctx, userId: user.id },
        { action: 'account.password_reset', entityType: 'user', entityId: user.id },
        tx,
      );
      return user.id;
    });
    if (!userId) throw invalidCode();
    await this.sessions.revokeAllForUser(userId);
  }

  /**
   * Confere o código mais recente do propósito e marca como usado. Código errado devolve null
   * (a transação precisa ser confirmada para a tentativa contar); o chamador lança o erro depois.
   */
  private async consumeCode(tx: Tx, email: string, code: string, purpose: Purpose) {
    const [user] = await tx.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) {
      await verifyPassword(await getDummyHash(), code);
      throw invalidCode();
    }
    const [token] = await tx
      .select()
      .from(emailTokens)
      .where(and(eq(emailTokens.userId, user.id), eq(emailTokens.purpose, purpose)))
      .orderBy(desc(emailTokens.createdAt))
      .limit(1)
      .for('update');
    if (!token) throw invalidCode();
    if (token.usedAt || token.expiresAt < new Date() || token.attempts >= CODE_MAX_ATTEMPTS) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'code_expired',
        'Este código expirou ou já foi usado. Peça um novo.',
      );
    }
    const expected = token.codeHash;
    const given = codeHash(user.id, code);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      await tx
        .update(emailTokens)
        .set({ attempts: token.attempts + 1 })
        .where(eq(emailTokens.id, token.id));
      return null;
    }
    await tx.update(emailTokens).set({ usedAt: new Date() }).where(eq(emailTokens.id, token.id));
    return user;
  }

  private async sendCode(userId: string, email: string, purpose: Purpose): Promise<void> {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.handle.db
      .update(emailTokens)
      .set({ usedAt: new Date() })
      .where(
        and(
          eq(emailTokens.userId, userId),
          eq(emailTokens.purpose, purpose),
          isNull(emailTokens.usedAt),
        ),
      );
    await this.handle.db.insert(emailTokens).values({
      userId,
      purpose,
      codeHash: codeHash(userId, code),
      expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60_000),
    });
    const verify = purpose === 'verify_email';
    const subject = verify
      ? `${code} é o seu código da Vendra`
      : `${code} é o código para trocar sua senha`;
    const intro = verify
      ? 'Use este código para confirmar seu e-mail e terminar o cadastro na Vendra.'
      : 'Use este código para criar uma senha nova na Vendra.';
    await this.mail.send({
      to: email,
      subject,
      text: `${intro}\n\nCódigo: ${code}\n\nEle vale por ${CODE_TTL_MINUTES} minutos.`,
      html: mailHtml(
        verify ? 'Confirme seu e-mail' : 'Troca de senha',
        [intro, `Ele vale por ${CODE_TTL_MINUTES} minutos.`],
        code,
      ),
    });
  }
}
