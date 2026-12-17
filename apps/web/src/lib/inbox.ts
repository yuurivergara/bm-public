/** Regras puras da caixa de entrada (janela de 24 h, respostas rápidas, status). */
import type { QuickReply } from './types';

const dayKey = (d: Date, timeZone?: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
const hhmm = (d: Date, timeZone?: string) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(d);

/** Janela de atendimento: até quando dá para responder com texto livre. */
export function windowState(
  windowEndsAt: string | null,
  now: Date = new Date(),
  timeZone?: string,
): { open: boolean; label: string } {
  const end = windowEndsAt ? new Date(windowEndsAt) : null;
  if (!end || end.getTime() <= now.getTime()) {
    return { open: false, label: 'Janela fechada: envie um modelo' };
  }
  const tomorrow = new Date(now.getTime() + 24 * 3600 * 1000);
  const when =
    dayKey(end, timeZone) === dayKey(now, timeZone)
      ? hhmm(end, timeZone)
      : dayKey(end, timeZone) === dayKey(tomorrow, timeZone)
        ? `amanhã, ${hhmm(end, timeZone)}`
        : new Intl.DateTimeFormat('pt-BR', {
            timeZone,
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
          }).format(end);
  return { open: true, label: `Janela aberta: responde até ${when}` };
}

/** Hora do balão (hoje: 14:32; outro dia: 12/12 14:32). */
export function bubbleTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  return dayKey(d) === dayKey(now)
    ? hhmm(d)
    : new Intl.DateTimeFormat('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }).format(d);
}

/** Horário curto da lista (hoje: hora; ontem: "ontem"; antes: data). */
export function listTime(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (dayKey(d) === dayKey(now)) return hhmm(d);
  if (dayKey(d) === dayKey(new Date(now.getTime() - 24 * 3600 * 1000))) return 'ontem';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' }).format(d);
}

/** Sugestões quando o texto inteiro é "/" + começo de um atalho. */
export function matchShortcuts(text: string, replies: QuickReply[]): QuickReply[] {
  const m = /^\/([a-z0-9-]*)$/i.exec(text.trimEnd());
  if (!m) return [];
  const prefix = (m[1] ?? '').toLowerCase();
  return replies.filter((r) => r.shortcut.startsWith(prefix));
}

/** Texto que é só "/atalho" vira o corpo da resposta rápida. */
export function expandShortcut(text: string, replies: QuickReply[]): string {
  const m = /^\/([a-z0-9-]+)$/i.exec(text.trim());
  if (!m) return text;
  const hit = replies.find((r) => r.shortcut === (m[1] ?? '').toLowerCase());
  return hit ? hit.body : text;
}

export type StatusTone = 'muted' | 'accent' | 'danger' | 'warn';
const STATUS: Record<string, { label: string; icon: string; tone: StatusTone }> = {
  sending: { label: 'Enviando', icon: '…', tone: 'muted' },
  accepted: { label: 'Enviada', icon: '✓', tone: 'muted' },
  sent: { label: 'Enviada', icon: '✓', tone: 'muted' },
  delivered: { label: 'Entregue', icon: '✓✓', tone: 'muted' },
  read: { label: 'Lida', icon: '✓✓', tone: 'accent' },
  failed: { label: 'Falhou', icon: '!', tone: 'danger' },
  uncertain: { label: 'Sem confirmação', icon: '?', tone: 'warn' },
};

export function statusInfo(status: string) {
  return STATUS[status] ?? { label: status, icon: '', tone: 'muted' as StatusTone };
}

export function formatBytes(n: number | null | undefined): string {
  if (n == null) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

/** Nome exibido do contato: perfil, telefone ou o nome de usuário (BSUID). */
export function contactName(c: {
  profileName: string | null;
  waPhone: string | null;
  waUserId: string | null;
}) {
  if (c.profileName) return c.profileName;
  if (c.waPhone) return `+${c.waPhone}`;
  return c.waUserId ?? 'Contato';
}

export const MESSAGE_MAX = 4096;
