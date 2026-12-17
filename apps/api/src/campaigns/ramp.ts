/**
 * Rampa oficial de limite de mensagens (docs/10 §5): 250 → 2 mil (scaling path) → 10 mil → 100 mil
 * → ilimitado (automatic scaling). Substitui o "aquecimento" artificial (fora de escopo): o caminho
 * é verificar a empresa e usar bem o limite atual.
 */
export const TIERS = [250, 2000, 10_000, 100_000] as const;

export interface RampInput {
  tier: string | null;
  /** Limite informado pela Meta (null com TIER_UNLIMITED). */
  limit: number | null;
  /** Usuários únicos que receberam template nos últimos 7 e 30 dias. */
  unique7d: number;
  unique30d: number;
  /** Status de verificação da empresa no portfolio (ex.: verified, pending, not_verified). */
  verificationStatus: string | null;
  /** Pior qualidade entre os números do portfolio (GREEN, YELLOW, RED, UNKNOWN). */
  worstQuality: string | null;
}

export interface Ramp {
  current: number | null;
  next: number | null;
  path: 'scaling' | 'automatic' | 'max';
  /** 0–1: quanto falta para a condição de subida. */
  progress: number;
  target: number | null;
  /** Passos em linguagem simples, na ordem. */
  steps: { text: string; done: boolean }[];
  blockers: string[];
}

const fmt = (n: number) => n.toLocaleString('pt-BR');

export function currentLimit(tier: string | null, limit: number | null): number | null {
  if (tier === 'TIER_UNLIMITED' && limit === null) return null;
  if (limit !== null) return limit;
  const m = /TIER_(\d+)(K)?/.exec(tier ?? '');
  if (m) return Number(m[1]) * (m[2] ? 1000 : 1);
  return 250;
}

export function rampOf(r: RampInput): Ramp {
  const current = currentLimit(r.tier, r.limit);
  const blockers: string[] = [];
  if (r.worstQuality === 'RED')
    blockers.push('Há número com qualidade baixa: a Meta não sobe o limite enquanto isso.');
  if (current === null) {
    return { current, next: null, path: 'max', progress: 1, target: null, steps: [], blockers };
  }
  const next = TIERS.find((t) => t > current) ?? null;
  if (current < 2000) {
    const verified = r.verificationStatus === 'verified';
    const target = 2000;
    return {
      current,
      next: 2000,
      path: 'scaling',
      progress: verified ? 1 : Math.min(1, r.unique30d / target),
      target,
      steps: [
        {
          text: 'Verificar a empresa na Meta (Central de Segurança do Business Manager). É o caminho mais rápido.',
          done: verified,
        },
        {
          text: `Ou entregar ${fmt(target)} mensagens a contatos diferentes em 30 dias, com modelos de boa qualidade (${fmt(r.unique30d)} até agora).`,
          done: r.unique30d >= target,
        },
        { text: 'A Meta revisa a qualidade e libera o novo limite.', done: false },
      ],
      blockers,
    };
  }
  const target = Math.ceil(current / 2);
  return {
    current,
    next: next ?? null,
    path: 'automatic',
    progress: Math.min(1, r.unique7d / target),
    target,
    steps: [
      {
        text: `Usar pelo menos metade do limite (${fmt(target)} contatos diferentes) nos últimos 7 dias: ${fmt(r.unique7d)} até agora.`,
        done: r.unique7d >= target,
      },
      {
        text: 'Manter a qualidade alta em todos os números e modelos.',
        done: r.worstQuality === 'GREEN',
      },
      {
        text: next
          ? `A Meta sobe para ${fmt(next)} em até 6 horas.`
          : 'A Meta sobe para ilimitado em até 6 horas.',
        done: false,
      },
    ],
    blockers,
  };
}
