import { formatDateTime, formatNumber, plural } from './format';

/** Horários do dia para a janela de envio (horário de Brasília). */
export const HOURS = Array.from({ length: 25 }, (_, h) => h);
export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** "2026-12-18T09:00" no fuso do navegador, para o campo datetime-local. */
export function localInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const posInt = (v: string) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

export interface Pace {
  when: 'now' | 'schedule';
  scheduledAt: string;
  waves: boolean;
  batchSize: string;
  batchInterval: string;
  dailyCap: string;
  window: boolean;
  windowStart: number;
  windowEnd: number;
}

/** Erros do passo de ritmo, por campo (vazio = ok). */
export function paceErrors(p: Pace, now = Date.now()): Record<string, string> {
  const e: Record<string, string> = {};
  if (p.when === 'schedule') {
    const t = new Date(p.scheduledAt).getTime();
    if (!p.scheduledAt || Number.isNaN(t)) e.scheduledAt = 'Escolha a data e a hora';
    else if (t < now + 60_000) e.scheduledAt = 'Escolha um horário no futuro';
  }
  if (p.waves) {
    if (!posInt(p.batchSize)) e.batchSize = 'Informe quantas mensagens por onda';
    if (!posInt(p.batchInterval) || Number(p.batchInterval) > 10_080)
      e.batchInterval = 'Informe o intervalo em minutos (até 7 dias)';
  }
  if (p.dailyCap.trim() && !posInt(p.dailyCap)) e.dailyCap = 'Use um número inteiro maior que zero';
  if (p.window && p.windowStart === p.windowEnd % 24)
    e.window = 'O início e o fim da janela precisam ser diferentes';
  return e;
}

/** Resumo do ritmo em uma frase, para a revisão. */
export function paceSummary(p: Pace): string {
  const parts: string[] = [];
  parts.push(
    p.when === 'schedule' && p.scheduledAt
      ? `começa em ${formatDateTime(new Date(p.scheduledAt).toISOString())}`
      : 'começa agora',
  );
  if (p.waves && posInt(p.batchSize) && posInt(p.batchInterval))
    parts.push(
      `ondas de ${formatNumber(Number(p.batchSize))} a cada ${plural(Number(p.batchInterval), 'minuto')}`,
    );
  if (posInt(p.dailyCap)) parts.push(`até ${formatNumber(Number(p.dailyCap))} por dia`);
  if (p.window) parts.push(`só entre ${hourLabel(p.windowStart)} e ${hourLabel(p.windowEnd)}`);
  else parts.push('a qualquer hora');
  const text = parts.join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
