import { type CampaignVariable, type DbHandle, orm, phoneNumbers, withTenant } from '@bm/db';
import { classifyMetaError, type MetaClient } from '@bm/meta-client';
import { decryptSecret, type KeyProvider, maskPhone, normalizePhone } from '@bm/shared';
import { HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AppError } from '../common/http';
import type { RequestContext } from '../common/request-context';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { AuditService } from '../core/audit.service';
import { DB, KEY_PROVIDER, META_CLIENT } from '../core/tokens';
import { lockWallet, messagePrice, walletBalance } from './campaign-billing';
import { effectiveLimit } from './campaigns.service';
import { analyzeTemplate, resolveParams, type TemplateParams } from './render';

const { eq, sql } = orm;

/** Mensagens de teste por empresa por hora (evita uso como canal de envio fora das campanhas). */
export const TEST_MESSAGES_PER_HOUR = 10;

export interface TestMessageInput {
  phoneNumberId: string;
  templateId: string;
  to: string;
  name?: string;
  variables: Record<string, CampaignVariable>;
  templateParams?: TemplateParams;
}

/** Ferramentas por número: saúde, etiquetas e mensagem de teste (F1, f1-01 e f1-05). */
@Injectable()
export class PhoneToolsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(KEY_PROVIDER) private readonly keys: KeyProvider,
    @Inject(META_CLIENT) private readonly meta: MetaClient,
    private readonly audit: AuditService,
  ) {}

  /** Números da empresa com a saúde de cada um e o que está na fila dele. */
  async health(tenantId: string) {
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const rows = [
        ...(await tx.execute<{
          id: string;
          display_phone: string | null;
          verified_name: string | null;
          status: string | null;
          quality: string | null;
          throughput: string | null;
          tier: string | null;
          limit_value: number | null;
          tags: string[];
          project_id: string | null;
          waba_name: string | null;
          portfolio_id: string;
          last_sent_at: Date | null;
          pending: number;
          sent_24h: number;
          running: number;
        }>(sql`
          select p.id, p.display_phone_number as display_phone, p.verified_name, p.status,
                 p.quality_rating as quality, p.throughput_level as throughput,
                 bp.messaging_limit_tier as tier, bp.messaging_limit_value as limit_value,
                 p.tags, p.project_id, w.name as waba_name, w.portfolio_id,
                 (select max(r.sent_at) from campaign_recipients r where r.phone_number_id = p.id) as last_sent_at,
                 (select count(*)::int from campaign_recipients r
                   where r.phone_number_id = p.id and r.status in ('pending', 'sending')) as pending,
                 (select count(*)::int from campaign_recipients r
                   where r.phone_number_id = p.id and r.sent_at > now() - interval '24 hours') as sent_24h,
                 (select count(distinct n.campaign_id)::int from campaign_numbers n
                    join campaigns c on c.id = n.campaign_id
                   where n.phone_number_id = p.id and c.status in ('running', 'scheduled', 'paused')) as running
            from phone_numbers p
            join whatsapp_accounts w on w.id = p.waba_id
            join business_portfolios bp on bp.id = w.portfolio_id
           order by p.display_phone_number`)),
      ];
      return {
        data: rows.map((r) => ({
          id: r.id,
          displayPhone: r.display_phone,
          verifiedName: r.verified_name,
          status: r.status,
          qualityRating: r.quality,
          throughput: r.throughput,
          tier: r.tier,
          portfolioLimit: effectiveLimit(r.tier, r.limit_value, this.config),
          tags: r.tags ?? [],
          projectId: r.project_id,
          wabaName: r.waba_name,
          portfolioId: r.portfolio_id,
          lastSentAt: r.last_sent_at,
          pending: r.pending,
          sent24h: r.sent_24h,
          activeCampaigns: r.running,
          issues: issuesOf(r),
        })),
      };
    });
  }

  async setTags(tenantId: string, phoneId: string, tags: string[], ctx: RequestContext) {
    const clean = [...new Set(tags.map((t) => t.trim()).filter(Boolean))].slice(0, 10);
    return withTenant(this.handle.db, tenantId, async (tx) => {
      const [before] = await tx
        .select({ tags: phoneNumbers.tags })
        .from(phoneNumbers)
        .where(eq(phoneNumbers.id, phoneId));
      if (!before)
        throw new AppError(HttpStatus.NOT_FOUND, 'phone_not_found', 'Número não encontrado');
      await tx
        .update(phoneNumbers)
        .set({ tags: clean, updatedAt: new Date() })
        .where(eq(phoneNumbers.id, phoneId));
      await this.audit.record(
        ctx,
        {
          action: 'phone_number.tags',
          entityType: 'phone_number',
          entityId: phoneId,
          tenantId,
          before: { tags: before.tags },
          after: { tags: clean },
        },
        tx,
      );
      return { id: phoneId, tags: clean };
    });
  }

  /**
   * Manda o modelo aprovado para um WhatsApp (o do próprio usuário) para conferir como chega.
   * Empresa aprovada, até TEST_MESSAGES_PER_HOUR por hora, cobrada como uma mensagem.
   */
  async sendTest(tenantId: string, input: TestMessageInput, ctx: RequestContext) {
    const to = normalizePhone(input.to);
    if (!to.ok) {
      throw new AppError(HttpStatus.BAD_REQUEST, 'invalid_phone', 'Telefone inválido', {
        fields: { to: 'Telefone inválido' },
      });
    }
    const [t] = [
      ...(await this.handle.db.execute<{ approval: string; tests: number }>(sql`
        select t.approval_status as approval,
               (select count(*)::int from audit_logs a
                 where a.tenant_id = t.id and a.action = 'message.test'
                   and a.created_at > now() - interval '1 hour') as tests
          from tenants t where t.id = ${tenantId}`)),
    ];
    if (!t) throw new NotFoundException('Cliente não encontrado');
    if (t.approval !== 'approved') {
      throw new AppError(
        HttpStatus.CONFLICT,
        'tenant_not_approved',
        'Sua empresa ainda está em análise. O teste libera assim que for aprovada.',
      );
    }
    if (t.tests >= TEST_MESSAGES_PER_HOUR) {
      throw new AppError(
        HttpStatus.TOO_MANY_REQUESTS,
        'test_limit',
        `Limite de ${TEST_MESSAGES_PER_HOUR} mensagens de teste por hora. Tente de novo mais tarde.`,
      );
    }
    const data = await withTenant(this.handle.db, tenantId, async (tx) => {
      const [r] = [
        ...(await tx.execute<{
          meta_phone_number_id: string;
          phone_waba: string;
          token_enc: Buffer | null;
          app_secret_enc: Buffer | null;
          conn_status: string | null;
        }>(sql`
          select p.meta_phone_number_id, p.waba_id as phone_waba, mc.access_token_enc as token_enc,
                 mc.app_secret_enc, mc.status as conn_status
            from phone_numbers p join whatsapp_accounts w on w.id = p.waba_id
            left join meta_connections mc on mc.id = w.connection_id
           where p.id = ${input.phoneNumberId}`)),
      ];
      if (!r) throw new AppError(HttpStatus.NOT_FOUND, 'phone_not_found', 'Número não encontrado');
      const [tpl] = [
        ...(await tx.execute<{
          name: string;
          language: string;
          status: string;
          waba_id: string;
          components: unknown;
          parameter_format: string | null;
          category: string | null;
        }>(sql`
          select name, language, status, waba_id, components, parameter_format, category
            from message_templates where id = ${input.templateId}`)),
      ];
      if (!tpl)
        throw new AppError(HttpStatus.NOT_FOUND, 'template_not_found', 'Modelo não encontrado');
      if (tpl.status !== 'APPROVED') {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'template_not_approved',
          `O modelo "${tpl.name}" não está aprovado pela Meta`,
        );
      }
      if (tpl.waba_id !== r.phone_waba) {
        throw new AppError(
          HttpStatus.UNPROCESSABLE_ENTITY,
          'template_phone_mismatch',
          'O modelo precisa ser da mesma conta de WhatsApp do número',
        );
      }
      if (!r.token_enc || r.conn_status !== 'active') {
        throw new AppError(
          HttpStatus.CONFLICT,
          'connection_inactive',
          'A conexão com a Meta não está ativa: reconecte o WhatsApp',
        );
      }
      const price = await messagePrice(tx, tenantId);
      if (price > 0) {
        await lockWallet(tx, tenantId);
        if ((await walletBalance(tx, tenantId)) < price) {
          throw new AppError(
            HttpStatus.CONFLICT,
            'insufficient_balance',
            'Saldo insuficiente para a mensagem de teste. Faça uma recarga.',
          );
        }
      }
      return {
        ...r,
        tpl,
        price,
        token: await decryptSecret(Buffer.from(r.token_enc), this.keys),
        appSecret: r.app_secret_enc
          ? await decryptSecret(Buffer.from(r.app_secret_enc), this.keys)
          : undefined,
      };
    });
    const analysis = analyzeTemplate(
      data.tpl.components,
      data.tpl.parameter_format,
      data.tpl.category,
    );
    if (analysis.unsupported) {
      throw new AppError(
        HttpStatus.UNPROCESSABLE_ENTITY,
        'template_not_supported',
        analysis.unsupported,
      );
    }
    const params = resolveParams(
      analysis,
      input.variables,
      { name: input.name?.trim() || 'Teste', attributes: {} },
      input.templateParams,
    );
    if (!params.ok) {
      throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'variables_missing', params.reason);
    }
    let wamid: string;
    try {
      ({ wamid } = await this.meta
        .withToken(data.token, data.appSecret)
        .sendTemplate(data.meta_phone_number_id, {
          to: to.e164,
          name: data.tpl.name,
          language: data.tpl.language,
          bodyParameters: params.params,
          header: params.header,
          buttons: params.buttons,
        }));
    } catch (err) {
      const info = classifyMetaError(err);
      throw new AppError(
        HttpStatus.BAD_GATEWAY,
        'meta_send_failed',
        `A Meta recusou o teste: ${info.description}${info.code ? ` (código ${info.code})` : ''}`,
      );
    }
    await withTenant(this.handle.db, tenantId, async (tx) => {
      if (data.price > 0) {
        await tx.execute(sql`
          insert into wallet_ledger (tenant_id, kind, amount_millis, note, created_by)
          values (${tenantId}, 'debit', ${-data.price}, ${`Mensagem de teste para ${maskPhone(to.e164)}`},
                  ${ctx.userId ?? null})`);
      }
      await this.audit.record(
        ctx,
        {
          action: 'message.test',
          entityType: 'phone_number',
          entityId: input.phoneNumberId,
          tenantId,
          after: { to: maskPhone(to.e164), templateId: input.templateId },
        },
        tx,
      );
    });
    return { wamid, to: maskPhone(to.e164), costMillis: data.price };
  }
}

/** Alertas em linguagem simples para o card do número. */
function issuesOf(r: { status: string | null; quality: string | null; tier: string | null }) {
  const out: string[] = [];
  if (r.status === 'restricted')
    out.push('Restrito pela Meta: os envios deste número estão bloqueados.');
  if (r.status === 'disconnected') out.push('Desconectado: registre o número de novo na Meta.');
  if (r.status === 'pending') out.push('Registro na Meta ainda não concluído.');
  if (r.quality === 'RED') out.push('Qualidade baixa: pause campanhas e revise modelo e lista.');
  else if (r.quality === 'YELLOW')
    out.push('Qualidade em atenção: muitos bloqueios ou denúncias recentes.');
  return out;
}
