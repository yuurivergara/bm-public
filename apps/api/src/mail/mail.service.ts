import { type DbHandle, emailOutbox, orm } from '@bm/db';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { createTransport, type Transporter } from 'nodemailer';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { DB } from '../core/tokens';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

/**
 * Todo e-mail da plataforma passa por aqui: fica registrado em email_outbox e, com SMTP_URL,
 * é enviado na hora. Sem SMTP (dev/test) fica pendente, e os testes leem o código do outbox.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transport?: Transporter;

  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    if (config.SMTP_URL) this.transport = createTransport(config.SMTP_URL);
  }

  async send(msg: MailMessage): Promise<void> {
    const [row] = await this.handle.db
      .insert(emailOutbox)
      .values({ toEmail: msg.to, subject: msg.subject, bodyText: msg.text, bodyHtml: msg.html })
      .returning({ id: emailOutbox.id });
    if (!this.transport || !row) return;
    try {
      await this.transport.sendMail({ from: this.config.MAIL_FROM, ...msg });
      await this.handle.db
        .update(emailOutbox)
        .set({ status: 'sent', sentAt: new Date() })
        .where(orm.eq(emailOutbox.id, row.id));
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.warn(`falha ao enviar e-mail ${row.id}: ${error}`);
      await this.handle.db
        .update(emailOutbox)
        .set({ status: 'failed', error: error.slice(0, 500) })
        .where(orm.eq(emailOutbox.id, row.id));
    }
  }
}

/** Corpo HTML simples e legível em qualquer cliente de e-mail (sem imagens remotas). */
export function mailHtml(title: string, paragraphs: string[], code?: string): string {
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3eee7;font-family:Arial,sans-serif;color:#1c1527">
<div style="max-width:520px;margin:0 auto;padding:32px 24px">
<p style="font-size:20px;font-weight:bold;margin:0 0 24px;color:#e5601a">Vendra</p>
<h1 style="font-size:22px;margin:0 0 16px">${esc(title)}</h1>
${paragraphs.map((p) => `<p style="font-size:16px;line-height:1.5;margin:0 0 14px">${esc(p)}</p>`).join('')}
${code ? `<p style="font-size:34px;letter-spacing:8px;font-weight:bold;background:#fff;border-radius:12px;padding:16px;text-align:center;margin:20px 0">${esc(code)}</p>` : ''}
<p style="font-size:13px;color:#625a70;margin-top:28px">Se não foi você, ignore este e-mail.</p>
</div></body></html>`;
}
