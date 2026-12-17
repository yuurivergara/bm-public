/** Fuso das janelas e do teto diário (D-21, F1): horário de Brasília. */
export const TIME_ZONE = 'America/Sao_Paulo';

export interface PacingRules {
  /** Até `batchSize` mensagens a cada `batchIntervalMinutes`. */
  batchSize: number | null;
  batchIntervalMinutes: number | null;
  dailyCap: number | null;
  /** Janela em horas cheias [início, fim); início > fim cruza a meia-noite (ex.: 20 → 2). */
  windowStartHour: number | null;
  windowEndHour: number | null;
}

export interface PacingState {
  now: Date;
  /** Enviadas (ou em envio) desde a meia-noite de hoje no fuso. */
  sentToday: number;
  /** Enviadas (ou em envio) dentro do intervalo da onda atual. */
  sentInBatch: number;
  /** Envio mais antigo dentro do intervalo da onda (quando a onda "libera"). */
  oldestInBatch: Date | null;
}

/** `allowance` = quantas podem sair agora (null = sem limite de ritmo); `waitUntil` quando 0. */
export type Pacing = { allowance: number | null } | { allowance: 0; waitUntil: Date };

const hourFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  hour: 'numeric',
  hourCycle: 'h23',
});

/** Hora (0–23) no fuso de Brasília. */
export function localHour(d: Date): number {
  return Number(hourFmt.format(d));
}

export function inWindow(hour: number, start: number, end: number): boolean {
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** Próximo instante, a partir de `from`, em que a hora local vira `hour` (início da hora cheia). */
export function nextLocalHour(from: Date, hour: number): Date {
  const t = new Date(from);
  t.setUTCMinutes(0, 0, 0);
  for (let i = 0; i < 49; i++) {
    t.setUTCHours(t.getUTCHours() + 1);
    if (localHour(t) === hour) return new Date(t);
  }
  throw new Error(`hora ${hour} não encontrada`);
}

export function pace(rules: PacingRules, s: PacingState): Pacing {
  const waits: Date[] = [];
  let allowance: number | null = null;
  const cap = (n: number) => {
    allowance = allowance === null ? n : Math.min(allowance, n);
  };

  if (rules.windowStartHour !== null && rules.windowEndHour !== null) {
    const h = localHour(s.now);
    if (!inWindow(h, rules.windowStartHour, rules.windowEndHour % 24)) {
      waits.push(nextLocalHour(s.now, rules.windowStartHour));
    }
  }
  if (rules.dailyCap !== null) {
    const left = rules.dailyCap - s.sentToday;
    if (left <= 0) {
      // amanhã, no começo da janela (ou à meia-noite, sem janela)
      const midnight = nextLocalHour(s.now, 0);
      waits.push(rules.windowStartHour ? nextLocalHour(midnight, rules.windowStartHour) : midnight);
    } else cap(left);
  }
  if (rules.batchSize !== null && rules.batchIntervalMinutes !== null) {
    const left = rules.batchSize - s.sentInBatch;
    if (left <= 0) {
      const base = s.oldestInBatch ?? s.now;
      waits.push(new Date(base.getTime() + rules.batchIntervalMinutes * 60_000));
    } else cap(left);
  }
  if (waits.length) {
    const until = new Date(Math.max(...waits.map((d) => d.getTime())));
    return {
      allowance: 0,
      waitUntil: until.getTime() > s.now.getTime() ? until : new Date(s.now.getTime() + 1000),
    };
  }
  return { allowance };
}
