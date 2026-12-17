import { randomInt } from 'node:crypto';
import {
  type DbHandle,
  type InventoryStatus,
  metaAssetRoutes,
  metaConnections,
  type NumberProviderKind,
  numberAssignments,
  numberCodeRequests,
  numberInventory,
  numberProviders,
  orm,
  phoneNumbers,
  setTenantContext,
  type Tx,
  tenants,
  whatsappAccounts,
  withTenant,
} from '@bm/db';
import { MetaApiError, type MetaClient } from '@bm/meta-client';
import {
  decryptSecret,
  encryptSecret,
  type KeyProvider,
  maskPhone,
  normalizePhone,
} from '@bm/shared';
import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { BillingService } from '../billing/billing.service';
import { lockWallet, walletBalance } from '../campaigns/campaign-billing';
import { AppError } from '../common/http';
import { metaWriteError } from '../common/meta-errors';
import type { RequestContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from '../core/audit.service';
import { DB, KEY_PROVIDER, META_CLIENT } from '../core/tokens';
import { TwilioApiError } from './twilio';
import { TwilioService } from './twilio.service';

const { and, asc, desc, eq, inArray, isNull, or, lte, sql } = orm;

export interface ProviderInput {
  name: string;
  apiKind: NumberProviderKind;
}

export interface InventoryInput {
  providerId: string;
  phone: string;
  monthlyCostBrl: number;
  notes?: string | null;
}

export interface PurchaseInput {
  /** Número escolhido na busca, em E.164. */
  phone: string;
  monthlyCostBrl: number;
  notes?: string | null;
}

/** Qual número detalhar na resposta (o recém-mexido). */
export interface Focus {
  assignmentId?: string;
  phoneId?: string;
}

/** Compra pelo cliente (D-25): sempre o próximo do estoque. */
export type BuyInput = Omit<AssignInput, 'inventoryId'>;

export interface AssignInput {
  /** WABA local (uuid) que receberá o número. */
  wabaId: string;
  /** Número específico do estoque; se omitido, usa o disponível mais antigo. */
  inventoryId?: string;
  /** Nome exibido solicitado à Meta. */
  verifiedName: string;
}

/** Separa E.164 em código do país + número nacional (para o add phone number da Meta). */
export function splitE164(e164: string): { cc: string; national: string } {
  // Inventário atual: Brasil. Outros países exigem tabela de DDI; recusamos explicitamente.
  if (e164.startsWith('+55')) return { cc: '55', national: e164.slice(3) };
  throw new AppError(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'unsupported_country',
    'Por enquanto só números do Brasil (+55) entram no estoque',
  );
}

@Injectable()
export class NumbersService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(META_CLIENT) private readonly meta: MetaClient,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly audit: AuditService,
    private readonly twilio: TwilioService,
    private readonly billing: BillingService,
  ) {}

  // ------------------------------------------------------------------ provedores

  listProviders() {
    return this.handle.db
      .select({
        id: numberProviders.id,
        name: numberProviders.name,
        apiKind: numberProviders.apiKind,
        createdAt: numberProviders.createdAt,
      })
      .from(numberProviders)
      .orderBy(asc(numberProviders.name));
  }

  async createProvider(input: ProviderInput, ctx: RequestContext) {
    return this.handle.db.transaction(async (tx) => {
      const [p] = await tx
        .insert(numberProviders)
        .values(input)
        .onConflictDoNothing({ target: numberProviders.name })
        .returning({
          id: numberProviders.id,
          name: numberProviders.name,
          apiKind: numberProviders.apiKind,
          createdAt: numberProviders.createdAt,
        });
      if (!p) throw new AppError(HttpStatus.CONFLICT, 'provider_exists', 'Provedor já cadastrado');
      await this.audit.record(
        ctx,
        {
          action: 'number_provider.create',
          entityType: 'number_provider',
          entityId: p.id,
          after: p,
        },
        tx,
      );
      return p;
    });
  }

  // ------------------------------------------------------------------ estoque

  async listInventory(status?: InventoryStatus) {
    const rows = await this.handle.db
      .select()
      .from(numberInventory)
      .where(status ? eq(numberInventory.status, status) : undefined)
      .orderBy(asc(numberInventory.acquiredAt));
    return rows.map((r) => ({ ...r, monthlyCostBrl: Number(r.monthlyCostBrl) }));
  }

  async addInventory(input: InventoryInput, ctx: RequestContext) {
    const e164 = this.parseOperatorNumber(input.phone);
    const provider = await this.provider(input.providerId);
    // Número já comprado na Twilio: confere que é desta conta e aponta o webhook de voz para cá.
    let providerRef: string | null = null;
    if (provider.apiKind === 'twilio') {
      try {
        const owned = await this.twilio.client().findOwned(e164);
        if (!owned) {
          throw new AppError(
            HttpStatus.UNPROCESSABLE_ENTITY,
            'twilio_number_not_owned',
            'Este número não está na conta da Twilio; compre-o pela busca do painel',
          );
        }
        await this.twilio.client().setVoiceUrl(owned.sid, this.twilio.voiceUrl());
        providerRef = owned.sid;
      } catch (err) {
        throw this.twilio.error(err);
      }
    }
    return this.insertInventory(
      { ...input, phoneE164: e164, providerRef, action: 'number_inventory.create' },
      ctx,
    );
  }

  /** Busca números fixos com voz à venda na Twilio (DDD opcional). */
  async searchAvailable(providerId: string, areaCode?: string) {
    const provider = await this.provider(providerId);
    this.assertTwilio(provider.apiKind);
    try {
      const found = await this.twilio.client().searchLocal('BR', { areaCode });
      return found.filter((n) => n.voice);
    } catch (err) {
      throw this.twilio.error(err);
    }
  }

  /**
   * Compra o número na Twilio (já com o webhook de voz apontado para a plataforma) e o põe no
   * estoque. Número brasileiro exige o pacote regulatório aprovado (TWILIO_BUNDLE_SID).
   */
  async purchase(providerId: string, input: PurchaseInput, ctx: RequestContext) {
    const e164 = this.parseOperatorNumber(input.phone);
    const provider = await this.provider(providerId);
    this.assertTwilio(provider.apiKind);
    const [dup] = await this.handle.db
      .select({ id: numberInventory.id })
      .from(numberInventory)
      .where(eq(numberInventory.phoneE164, e164));
    if (dup) throw new AppError(HttpStatus.CONFLICT, 'number_exists', 'Número já está no estoque');
    let bought: { sid: string };
    try {
      bought = await this.twilio.client().buy({
        phoneNumber: e164,
        voiceUrl: this.twilio.voiceUrl(),
        friendlyName: 'bm-platform',
        bundleSid: this.config.TWILIO_BUNDLE_SID,
        addressSid: this.config.TWILIO_ADDRESS_SID,
      });
    } catch (err) {
      throw this.twilio.error(err);
    }
    return this.insertInventory(
      {
        providerId,
        phoneE164: e164,
        monthlyCostBrl: input.monthlyCostBrl,
        notes: input.notes,
        providerRef: bought.sid,
        action: 'number_inventory.purchase',
      },
      ctx,
    );
  }

  /**
   * Cancela um número que não está com cliente (disponível ou em quarentena): libera na Twilio,
   * quando é de lá, e tira do estoque. Não há volta: a Twilio pode vender o número para outro.
   */
  async cancelInventory(inventoryId: string, reason: string, ctx: RequestContext) {
    const [inv] = await this.handle.db
      .select({
        id: numberInventory.id,
        status: numberInventory.status,
        phoneE164: numberInventory.phoneE164,
        providerRef: numberInventory.providerRef,
        apiKind: numberProviders.apiKind,
      })
      .from(numberInventory)
      .innerJoin(numberProviders, eq(numberProviders.id, numberInventory.providerId))
      .where(eq(numberInventory.id, inventoryId));
    if (!inv) throw new NotFoundException('Número do estoque não encontrado');
    if (inv.status !== 'available' && inv.status !== 'quarantine') {
      throw new AppError(
        HttpStatus.CONFLICT,
        'number_in_use',
        'Só dá para cancelar número disponível ou em quarentena; libere o cliente antes',
      );
    }
    if (inv.apiKind === 'twilio' && inv.providerRef) {
      try {
        await this.twilio.client().release(inv.providerRef);
      } catch (err) {
        // 404: já não está na conta (cancelado no console da Twilio)
        if (!(err instanceof TwilioApiError && err.status === 404)) throw this.twilio.error(err);
      }
    }
    return this.handle.db.transaction(async (tx) => {
      const [row] = await tx
        .update(numberInventory)
        .set({ status: 'cancelled', cancelledAt: new Date(), updatedAt: new Date() })
        .where(eq(numberInventory.id, inventoryId))
        .returning();
      if (!row) throw new NotFoundException('Número do estoque não encontrado');
      await this.audit.record(
        ctx,
        {
          action: 'number_inventory.cancel',
          entityType: 'number_inventory',
          entityId: row.id,
          after: { reason, phone: maskPhone(row.phoneE164), released: inv.apiKind === 'twilio' },
        },
        tx,
      );
      return { ...row, monthlyCostBrl: Number(row.monthlyCostBrl) };
    });
  }

  private async provider(providerId: string) {
    const [provider] = await this.handle.db
      .select({ id: numberProviders.id, apiKind: numberProviders.apiKind })
      .from(numberProviders)
      .where(eq(numberProviders.id, providerId));
    if (!provider) throw new NotFoundException('Provedor não encontrado');
    return provider;
  }

  private assertTwilio(kind: NumberProviderKind) {
    if (kind !== 'twilio') {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'provider_not_twilio',
        'Busca e compra por API só existem para o fornecedor Twilio',
      );
    }
  }

  private async insertInventory(
    input: {
      providerId: string;
      phoneE164: string;
      monthlyCostBrl: number;
      notes?: string | null;
      providerRef: string | null;
      action: string;
    },
    ctx: RequestContext,
  ) {
    const e164 = input.phoneE164;
    return this.handle.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(numberInventory)
        .values({
          providerId: input.providerId,
          phoneE164: e164,
          monthlyCostBrl: input.monthlyCostBrl.toFixed(2),
          notes: input.notes ?? null,
          providerRef: input.providerRef,
        })
        .onConflictDoNothing({ target: numberInventory.phoneE164 })
        .returning();
      if (!row)
        throw new AppError(HttpStatus.CONFLICT, 'number_exists', 'Número já está no estoque');
      await this.audit.record(
        ctx,
        {
          action: input.action,
          entityType: 'number_inventory',
          entityId: row.id,
          after: { ...row, phoneE164: maskPhone(row.phoneE164) },
        },
        tx,
      );
      return { ...row, monthlyCostBrl: Number(row.monthlyCostBrl) };
    });
  }

  /**
   * Números do operador entram sempre em E.164 explícito: nada de "corrigir" nono dígito num
   * número virtual (ele pode ser fixo).
   */
  private parseOperatorNumber(raw: string): string {
    const trimmed = raw.trim();
    const n = normalizePhone(trimmed);
    if (
      !trimmed.startsWith('+') ||
      !n.ok ||
      n.fixedNinthDigit ||
      n.e164 !== trimmed.replace(/[^\d+]/g, '')
    ) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'invalid_phone',
        'Informe o número em E.164 exato, ex.: +5511912345678',
      );
    }
    splitE164(n.e164);
    return n.e164;
  }

  // ------------------------------------------------------------------ atribuição (D-13)

  /**
   * Números do cliente (D-24: vários, até o limite do plano) e o que está em ativação: atribuição +
   * número na WABA + estado do registro. `focus` escolhe qual detalhar (o recém-mexido).
   */
  async tenantNumber(tenantId: string, focus: Focus = {}) {
    await this.requireTenant(tenantId);
    return withTenant(this.handle.db, tenantId, (tx) => this.currentView(tx, tenantId, focus));
  }

  /**
   * Compra pelo próprio cliente (D-25): pega o próximo número do estoque, cobra a primeira
   * mensalidade da carteira e adiciona à conta do WhatsApp dele. Sem estoque → 409 (a equipe
   * repõe; compra direta no provedor fica com a equipe, que paga o número).
   */
  async buy(tenantId: string, input: BuyInput, ctx: RequestContext) {
    const [t] = await this.handle.db
      .select({ approvalStatus: tenants.approvalStatus })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!t) throw new NotFoundException('Cliente não encontrado');
    if (t.approvalStatus !== 'approved') {
      throw new AppError(
        HttpStatus.CONFLICT,
        'tenant_not_approved',
        'Sua empresa ainda está em análise. A compra de números libera assim que for aprovada.',
      );
    }
    return this.assign(tenantId, input, ctx, { charge: true });
  }

  /**
   * Atribui um número do estoque e o adiciona à WABA do cliente na Meta. Idempotente: repetir a
   * chamada depois de uma falha na Meta retoma do ponto em que parou, sem duplicar ativos.
   */
  async assign(
    tenantId: string,
    input: AssignInput,
    ctx: RequestContext,
    opts: { charge?: boolean } = {},
  ) {
    await this.requireTenant(tenantId);

    const assignment = await this.handle.db.transaction(async (tx) => {
      await setTenantContext(tx, tenantId);
      const waba = await this.wabaWithToken(tx, input.wabaId);

      // Um número em ativação por vez: repetir (ex.: depois de falha na Meta) retoma o mesmo, sem
      // comprar outro. Só depois de ativo dá para pedir o próximo.
      const actives = await tx
        .select({
          a: numberAssignments,
          registrationStatus: phoneNumbers.registrationStatus,
        })
        .from(numberAssignments)
        .leftJoin(phoneNumbers, eq(phoneNumbers.id, numberAssignments.phoneNumberId))
        .where(isNull(numberAssignments.releasedAt))
        .orderBy(asc(numberAssignments.assignedAt));
      const pending = actives.find(
        (r) => !r.a.phoneNumberId || r.registrationStatus !== 'registered',
      );
      if (pending) {
        if (input.inventoryId && pending.a.inventoryId !== input.inventoryId) {
          throw new AppError(
            HttpStatus.CONFLICT,
            'number_in_activation',
            'Termine de ativar o número em andamento antes de adicionar outro',
          );
        }
        return { ...pending.a, waba };
      }
      // o número pedido já está com este cliente (e ativo): nada a fazer
      const same = actives.find((r) => r.a.inventoryId === input.inventoryId);
      if (input.inventoryId && same) return { ...same.a, waba };

      // D-24: vários números, até o limite `numbers` do plano
      const [used] = [
        ...(await tx.execute<{ n: number }>(sql`
          select (select count(*) from phone_numbers where status <> 'disconnected')::int
               + (select count(*) from number_assignments
                   where released_at is null and phone_number_id is null)::int as n`)),
      ];
      await this.billing.assertWithinLimit(tx, tenantId, 'numbers', used?.n ?? 0);

      const [inv] = await tx
        .select()
        .from(numberInventory)
        .where(
          and(
            input.inventoryId ? eq(numberInventory.id, input.inventoryId) : undefined,
            or(
              eq(numberInventory.status, 'available'),
              and(
                eq(numberInventory.status, 'quarantine'),
                lte(numberInventory.quarantineUntil, sql`now()`),
              ),
            ),
          ),
        )
        .orderBy(asc(numberInventory.acquiredAt))
        .limit(1)
        .for('update', input.inventoryId ? {} : { skipLocked: true });
      if (!inv) {
        throw new AppError(
          HttpStatus.CONFLICT,
          'number_unavailable',
          input.inventoryId
            ? 'Número indisponível (atribuído, em quarentena ou cancelado)'
            : 'Não há número disponível no estoque',
        );
      }
      let charged = 0;
      if (opts.charge) {
        const [plan] = [
          ...(await tx.execute<{ price: number }>(sql`
            select p.number_price_millis as price
              from subscriptions s join plans p on p.id = s.plan_id
             where s.tenant_id = ${tenantId} and s.status in ('trial', 'active')`)),
        ];
        if (!plan) {
          throw new AppError(
            HttpStatus.CONFLICT,
            'no_plan',
            'Sua conta ainda não tem um plano ativo. Escolha um plano para comprar números.',
          );
        }
        charged = Number(plan.price);
        if (charged > 0) {
          await lockWallet(tx, tenantId);
          const balance = await walletBalance(tx, tenantId);
          if (balance < charged) {
            throw new AppError(
              HttpStatus.CONFLICT,
              'insufficient_balance',
              'Saldo insuficiente para a primeira mensalidade do número. Faça uma recarga.',
              { needed: charged, balance },
            );
          }
          await tx.execute(sql`
            insert into wallet_ledger (tenant_id, kind, amount_millis, note, created_by)
            values (${tenantId}, 'debit', ${-charged},
                    ${`Número ${maskPhone(inv.phoneE164)}: primeira mensalidade`}, ${ctx.userId ?? null})`);
        }
      }
      await tx
        .update(numberInventory)
        .set({ status: 'verifying', quarantineUntil: null, updatedAt: new Date() })
        .where(eq(numberInventory.id, inv.id));
      const [row] = await tx
        .insert(numberAssignments)
        .values({ inventoryId: inv.id, tenantId, assignedBy: ctx.userId ?? null })
        .returning();
      if (!row) throw new Error('falha ao criar atribuição');
      await this.audit.record(
        ctx,
        {
          action: 'number.assign',
          entityType: 'number_assignment',
          entityId: row.id,
          tenantId,
          after: {
            inventoryId: inv.id,
            phone: maskPhone(inv.phoneE164),
            wabaId: input.wabaId,
            ...(opts.charge ? { boughtByCustomer: true, chargedMillis: charged } : {}),
          },
        },
        tx,
      );
      return { ...row, waba };
    });

    if (!assignment.phoneNumberId) {
      await this.addToWaba(
        tenantId,
        assignment.id,
        assignment.inventoryId,
        assignment.waba,
        input,
        ctx,
      );
    }
    return this.tenantNumber(tenantId, { assignmentId: assignment.id });
  }

  /** Passo 1 do registro: adiciona o número à WABA (POST /{waba-id}/phone_numbers). */
  private async addToWaba(
    tenantId: string,
    assignmentId: string,
    inventoryId: string,
    waba: { id: string; metaWabaId: string; token: string; appSecret?: string },
    input: AssignInput,
    ctx: RequestContext,
  ) {
    const [inv] = await this.handle.db
      .select()
      .from(numberInventory)
      .where(eq(numberInventory.id, inventoryId));
    if (!inv) throw new NotFoundException('Número do estoque não encontrado');
    const { cc, national } = splitE164(inv.phoneE164);

    let metaPhoneId: string;
    try {
      ({ id: metaPhoneId } = await this.meta
        .withToken(waba.token, waba.appSecret)
        .addPhoneNumber(waba.metaWabaId, {
          cc,
          phoneNumber: national,
          verifiedName: input.verifiedName,
        }));
    } catch (err) {
      throw metaWriteError(err);
    }

    await withTenant(this.handle.db, tenantId, async (tx) => {
      const [phone] = await tx
        .insert(phoneNumbers)
        .values({
          tenantId,
          wabaId: waba.id,
          metaPhoneNumberId: metaPhoneId,
          phoneE164: inv.phoneE164,
          verifiedName: input.verifiedName,
          status: 'pending',
          inventoryId,
          registrationStatus: 'added',
        })
        .onConflictDoUpdate({
          target: phoneNumbers.metaPhoneNumberId,
          set: { inventoryId, registrationStatus: 'added', updatedAt: new Date() },
        })
        .returning({ id: phoneNumbers.id });
      if (!phone) throw new Error('falha ao gravar número');
      await tx
        .update(numberAssignments)
        .set({ phoneNumberId: phone.id })
        .where(eq(numberAssignments.id, assignmentId));
      await tx
        .insert(metaAssetRoutes)
        .values({ metaId: metaPhoneId, assetType: 'phone_number', tenantId })
        .onConflictDoNothing();
      await this.audit.record(
        ctx,
        {
          action: 'number.add_to_waba',
          entityType: 'phone_number',
          entityId: phone.id,
          tenantId,
          after: { metaPhoneNumberId: metaPhoneId, phone: maskPhone(inv.phoneE164) },
        },
        tx,
      );
    });
  }

  // ------------------------------------------------------------------ verificação e registro

  /** Passo 2: solicita o código (SMS ou voz) para o número. */
  async requestCode(
    tenantId: string,
    phoneId: string,
    input: { method: 'SMS' | 'VOICE'; language: string },
    ctx: RequestContext,
  ) {
    const p = await this.phoneWithToken(tenantId, phoneId);
    this.assertStep(p.registrationStatus, ['added', 'code_requested']);
    // Número da Twilio: fixo, só recebe ligação; a plataforma atende e confirma o código sozinha.
    const twilioInv = p.inventoryId ? await this.twilioInventory(p.inventoryId) : undefined;
    if (twilioInv) input = { ...input, method: 'VOICE' };
    try {
      await this.meta.withToken(p.token, p.appSecret).requestCode(p.metaPhoneNumberId, input);
    } catch (err) {
      // §10.2: 136024 = número já verificado → pula direto para o registro
      if (err instanceof MetaApiError && err.code === 136024) {
        await this.setStep(tenantId, phoneId, 'code_verified', ctx, 'number.already_verified', {});
        return this.tenantNumber(tenantId, { phoneId });
      }
      await this.callMeta(tenantId, phoneId, () => Promise.reject(err));
    }
    await this.setStep(tenantId, phoneId, 'code_requested', ctx, 'number.request_code', {
      method: input.method,
    });
    if (twilioInv) await this.openCodeRequest(tenantId, phoneId, twilioInv.id, input.language);
    return this.tenantNumber(tenantId, { phoneId });
  }

  /** Estoque da Twilio por trás do número (undefined = fornecedor manual). */
  private async twilioInventory(inventoryId: string) {
    const [inv] = await this.handle.db
      .select({ id: numberInventory.id })
      .from(numberInventory)
      .innerJoin(numberProviders, eq(numberProviders.id, numberInventory.providerId))
      .where(and(eq(numberInventory.id, inventoryId), eq(numberProviders.apiKind, 'twilio')));
    return inv;
  }

  /** Abre a espera pela ligação da Meta (fecha as anteriores do mesmo número). */
  private async openCodeRequest(
    tenantId: string,
    phoneId: string,
    inventoryId: string,
    metaLanguage: string,
  ) {
    const language = metaLanguage.startsWith('en') ? 'en-US' : 'pt-BR';
    await this.handle.db.transaction(async (tx) => {
      await tx
        .update(numberCodeRequests)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(
          and(
            eq(numberCodeRequests.inventoryId, inventoryId),
            inArray(numberCodeRequests.status, ['waiting', 'listening']),
          ),
        );
      await tx.insert(numberCodeRequests).values({
        tenantId,
        inventoryId,
        phoneNumberId: phoneId,
        language,
        expiresAt: new Date(Date.now() + this.config.NUMBER_CODE_CALL_TTL_MINUTES * 60_000),
      });
    });
  }

  /** Passo 3: confirma o código recebido (fallback manual do FR-NUM-04). */
  async verifyCode(tenantId: string, phoneId: string, code: string, ctx: RequestContext) {
    const p = await this.phoneWithToken(tenantId, phoneId);
    this.assertStep(p.registrationStatus, ['code_requested']);
    await this.callMeta(tenantId, phoneId, () =>
      this.meta.withToken(p.token, p.appSecret).verifyCode(p.metaPhoneNumberId, code),
    );
    await this.setStep(tenantId, phoneId, 'code_verified', ctx, 'number.verify_code', {});
    return this.tenantNumber(tenantId, { phoneId });
  }

  /**
   * Passo 4: registra o número na Cloud API com o PIN da verificação em duas etapas. O PIN é
   * gerado aqui (6 dígitos), guardado cifrado e nunca devolvido.
   */
  async register(tenantId: string, phoneId: string, ctx: RequestContext) {
    const p = await this.phoneWithToken(tenantId, phoneId);
    // 'registered': re-registro após aprovação de nome (§10.4)
    this.assertStep(p.registrationStatus, ['code_verified', 'deregistered', 'registered']);
    const pin = p.pinEnc
      ? await decryptSecret(p.pinEnc, this.keys)
      : String(randomInt(0, 1_000_000)).padStart(6, '0');
    if (!p.pinEnc) {
      const pinEnc = await encryptSecret(pin, this.keys);
      await withTenant(this.handle.db, tenantId, (tx) =>
        tx
          .update(phoneNumbers)
          .set({ twoStepPinEnc: pinEnc, pinKeyId: this.keys.keyId })
          .where(eq(phoneNumbers.id, phoneId)),
      );
    }
    await this.callMeta(tenantId, phoneId, () =>
      this.meta.withToken(p.token, p.appSecret).registerPhone(p.metaPhoneNumberId, pin),
    );
    await withTenant(this.handle.db, tenantId, async (tx) => {
      await tx
        .update(phoneNumbers)
        .set({
          registrationStatus: 'registered',
          registrationError: null,
          registeredAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(phoneNumbers.id, phoneId));
      const [phone] = await tx
        .select({ inventoryId: phoneNumbers.inventoryId })
        .from(phoneNumbers)
        .where(eq(phoneNumbers.id, phoneId));
      if (phone?.inventoryId) {
        await tx
          .update(numberInventory)
          .set({ status: 'active', updatedAt: new Date() })
          .where(eq(numberInventory.id, phone.inventoryId));
      }
      await this.audit.record(
        ctx,
        { action: 'number.register', entityType: 'phone_number', entityId: phoneId, tenantId },
        tx,
      );
    });
    return this.tenantNumber(tenantId, { phoneId });
  }

  // ------------------------------------------------------------------ liberação (offboarding)

  /**
   * Libera o número do cliente: desregistra na Meta (melhor esforço), encerra a atribuição e
   * põe o número em quarentena (FR-NUM-05). Não existe "mover" número entre clientes ativos.
   */
  async release(tenantId: string, reason: string, ctx: RequestContext, assignmentId?: string) {
    await this.requireTenant(tenantId);
    const actives = await withTenant(this.handle.db, tenantId, (tx) =>
      tx
        .select()
        .from(numberAssignments)
        .where(
          and(
            isNull(numberAssignments.releasedAt),
            assignmentId ? eq(numberAssignments.id, assignmentId) : undefined,
          ),
        ),
    );
    if (!assignmentId && actives.length > 1) {
      throw new AppError(
        HttpStatus.BAD_REQUEST,
        'assignment_required',
        'O cliente tem mais de um número: diga qual liberar (assignmentId)',
      );
    }
    const current = actives[0];
    if (!current) {
      throw new AppError(
        HttpStatus.NOT_FOUND,
        'no_assignment',
        'O cliente não tem número atribuído',
      );
    }

    let deregisterError: string | null = null;
    if (current.phoneNumberId) {
      const p = await this.phoneWithToken(tenantId, current.phoneNumberId);
      if (p.registrationStatus === 'registered') {
        try {
          await this.meta.withToken(p.token, p.appSecret).deregisterPhone(p.metaPhoneNumberId);
        } catch (err) {
          deregisterError = metaWriteError(err).message;
        }
      }
    }

    const until = new Date(Date.now() + this.config.NUMBER_QUARANTINE_DAYS * 86_400_000);
    await this.handle.db.transaction(async (tx) => {
      await setTenantContext(tx, tenantId);
      await tx
        .update(numberAssignments)
        .set({ releasedAt: new Date(), releaseReason: reason })
        .where(eq(numberAssignments.id, current.id));
      if (current.phoneNumberId) {
        await tx
          .update(phoneNumbers)
          .set({
            status: 'disconnected',
            registrationStatus: deregisterError ? undefined : 'deregistered',
            registrationError: deregisterError,
            updatedAt: new Date(),
          })
          .where(eq(phoneNumbers.id, current.phoneNumberId));
      }
      await tx
        .update(numberInventory)
        .set({ status: 'quarantine', quarantineUntil: until, updatedAt: new Date() })
        .where(eq(numberInventory.id, current.inventoryId));
      await this.audit.record(
        ctx,
        {
          action: 'number.release',
          entityType: 'number_assignment',
          entityId: current.id,
          tenantId,
          after: { reason, quarantineUntil: until.toISOString(), deregisterError },
        },
        tx,
      );
    });
    return { released: true, quarantineUntil: until, deregisterError };
  }

  // ------------------------------------------------------------------ apoio

  private async currentView(tx: Tx, tenantId: string, focus: Focus) {
    const rows = await tx
      .select({
        assignmentId: numberAssignments.id,
        inventoryId: numberAssignments.inventoryId,
        assignedAt: numberAssignments.assignedAt,
        phoneNumberId: numberAssignments.phoneNumberId,
        phoneE164: numberInventory.phoneE164,
        registrationStatus: phoneNumbers.registrationStatus,
        status: phoneNumbers.status,
      })
      .from(numberAssignments)
      .innerJoin(numberInventory, eq(numberInventory.id, numberAssignments.inventoryId))
      .leftJoin(phoneNumbers, eq(phoneNumbers.id, numberAssignments.phoneNumberId))
      .where(isNull(numberAssignments.releasedAt))
      .orderBy(asc(numberAssignments.assignedAt));
    const [extra] = [
      ...(await tx.execute<{
        used: number;
        max: number | null;
        price: number | null;
        stock: boolean;
      }>(sql`
        select (select count(*) from phone_numbers where status <> 'disconnected')::int
             + (select count(*) from number_assignments
                 where released_at is null and phone_number_id is null)::int as used,
               (p.limits->>'numbers')::int as max, p.number_price_millis as price,
               exists (select 1 from number_inventory i
                        where i.status = 'available'
                           or (i.status = 'quarantine' and i.quarantine_until <= now())) as stock
          from (select 1) x
          left join subscriptions s on s.tenant_id = ${tenantId} and s.status in ('trial', 'active')
          left join plans p on p.id = s.plan_id`)),
    ];
    const summary = {
      numbers: rows.map(({ inventoryId: _i, ...r }) => r),
      limit: { used: extra?.used ?? 0, max: extra?.max ?? null },
      /** D-25: mensalidade de cada número comprado conosco (null = sem plano) */
      priceMillis: extra?.price === null || extra?.price === undefined ? null : Number(extra.price),
      stockAvailable: !!extra?.stock,
    };
    // detalha o número em foco; senão o primeiro que ainda não terminou a ativação
    const a =
      rows.find((r) =>
        focus.assignmentId
          ? r.assignmentId === focus.assignmentId
          : focus.phoneId
            ? r.phoneNumberId === focus.phoneId
            : false,
      ) ??
      rows.find((r) => r.registrationStatus !== 'registered') ??
      rows.at(-1);
    if (!a) return { assignment: null, phoneNumber: null, codeRequest: null, ...summary };
    const [inv] = await tx
      .select({
        phoneE164: numberInventory.phoneE164,
        status: numberInventory.status,
        providerKind: numberProviders.apiKind,
      })
      .from(numberInventory)
      .innerJoin(numberProviders, eq(numberProviders.id, numberInventory.providerId))
      .where(eq(numberInventory.id, a.inventoryId));
    const phone = a.phoneNumberId
      ? (
          await tx
            .select({
              id: phoneNumbers.id,
              metaPhoneNumberId: phoneNumbers.metaPhoneNumberId,
              phoneE164: phoneNumbers.phoneE164,
              verifiedName: phoneNumbers.verifiedName,
              status: phoneNumbers.status,
              registrationStatus: phoneNumbers.registrationStatus,
              registrationError: phoneNumbers.registrationError,
              registeredAt: phoneNumbers.registeredAt,
            })
            .from(phoneNumbers)
            .where(eq(phoneNumbers.id, a.phoneNumberId))
        )[0]
      : undefined;
    const [codeRequest] = phone
      ? await tx
          .select({
            status: numberCodeRequests.status,
            error: numberCodeRequests.error,
            expiresAt: numberCodeRequests.expiresAt,
            updatedAt: numberCodeRequests.updatedAt,
          })
          .from(numberCodeRequests)
          .where(eq(numberCodeRequests.phoneNumberId, phone.id))
          .orderBy(desc(numberCodeRequests.createdAt))
          .limit(1)
      : [];
    return {
      assignment: {
        assignmentId: a.assignmentId,
        inventoryId: a.inventoryId,
        assignedAt: a.assignedAt,
        phoneNumberId: a.phoneNumberId,
        phoneE164: inv?.phoneE164 ?? null,
        inventoryStatus: inv?.status ?? null,
        providerKind: inv?.providerKind ?? null,
      },
      phoneNumber: phone ?? null,
      /** Ligação de código (Twilio): a plataforma atende e confirma sozinha. */
      codeRequest: codeRequest ?? null,
      ...summary,
    };
  }

  private async callMeta(tenantId: string, phoneId: string, fn: () => Promise<unknown>) {
    try {
      await fn();
    } catch (err) {
      const appErr = metaWriteError(err);
      await withTenant(this.handle.db, tenantId, (tx) =>
        tx
          .update(phoneNumbers)
          .set({ registrationError: appErr.message.slice(0, 500), updatedAt: new Date() })
          .where(eq(phoneNumbers.id, phoneId)),
      );
      throw appErr;
    }
  }

  private async setStep(
    tenantId: string,
    phoneId: string,
    step: 'code_requested' | 'code_verified',
    ctx: RequestContext,
    action: string,
    after: Record<string, unknown>,
  ) {
    await withTenant(this.handle.db, tenantId, async (tx) => {
      await tx
        .update(phoneNumbers)
        .set({ registrationStatus: step, registrationError: null, updatedAt: new Date() })
        .where(eq(phoneNumbers.id, phoneId));
      await this.audit.record(
        ctx,
        { action, entityType: 'phone_number', entityId: phoneId, tenantId, after },
        tx,
      );
    });
  }

  private assertStep(current: string | null, allowed: string[]) {
    if (!current || !allowed.includes(current)) {
      throw new AppError(
        HttpStatus.CONFLICT,
        'invalid_registration_step',
        `Passo inválido para o estado atual do registro (${current ?? 'sem registro pela plataforma'})`,
        { current, allowed },
      );
    }
  }

  private async phoneWithToken(tenantId: string, phoneId: string) {
    const row = await withTenant(this.handle.db, tenantId, async (tx) => {
      const [r] = await tx
        .select({
          metaPhoneNumberId: phoneNumbers.metaPhoneNumberId,
          registrationStatus: phoneNumbers.registrationStatus,
          inventoryId: phoneNumbers.inventoryId,
          pinEnc: phoneNumbers.twoStepPinEnc,
          tokenEnc: metaConnections.accessTokenEnc,
          appSecretEnc: metaConnections.appSecretEnc,
          connStatus: metaConnections.status,
        })
        .from(phoneNumbers)
        .innerJoin(whatsappAccounts, eq(whatsappAccounts.id, phoneNumbers.wabaId))
        .innerJoin(metaConnections, eq(metaConnections.id, whatsappAccounts.connectionId))
        .where(eq(phoneNumbers.id, phoneId));
      return r;
    });
    if (!row) throw new NotFoundException('Número não encontrado');
    this.assertConnection(row.connStatus);
    return {
      ...row,
      token: await decryptSecret(row.tokenEnc, this.keys),
      appSecret: row.appSecretEnc ? await decryptSecret(row.appSecretEnc, this.keys) : undefined,
    };
  }

  private async wabaWithToken(tx: Tx, wabaId: string) {
    const [w] = await tx
      .select({
        id: whatsappAccounts.id,
        metaWabaId: whatsappAccounts.metaWabaId,
        tokenEnc: metaConnections.accessTokenEnc,
        appSecretEnc: metaConnections.appSecretEnc,
        connStatus: metaConnections.status,
      })
      .from(whatsappAccounts)
      .innerJoin(metaConnections, eq(metaConnections.id, whatsappAccounts.connectionId))
      .where(eq(whatsappAccounts.id, wabaId));
    if (!w) throw new NotFoundException('WABA não encontrada para este cliente');
    this.assertConnection(w.connStatus);
    return {
      id: w.id,
      metaWabaId: w.metaWabaId,
      token: await decryptSecret(w.tokenEnc, this.keys),
      appSecret: w.appSecretEnc ? await decryptSecret(w.appSecretEnc, this.keys) : undefined,
    };
  }

  private assertConnection(status: string) {
    if (status !== 'active') {
      throw new AppError(
        HttpStatus.CONFLICT,
        'meta_connection_broken',
        'A conexão com a Meta deste cliente não está ativa; reconecte os ativos',
      );
    }
  }

  private async requireTenant(tenantId: string) {
    const [t] = await this.handle.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    if (!t) throw new NotFoundException('Cliente não encontrado');
  }
}
