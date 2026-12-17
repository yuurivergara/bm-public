/**
 * Cobrança (D-18): valores em milésimos de real (inteiros), para o preço por mensagem não perder
 * precisão. 1 real = 1000 millis. A exibição arredonda para centavos.
 */
export const PLAN_LIMIT_KEYS = [
  'numbers',
  'users',
  'contacts',
  'lists',
  'templates',
  'automations',
  'concurrentCampaigns',
] as const;
export type PlanLimitKey = (typeof PLAN_LIMIT_KEYS)[number];
/** Limite ausente = sem limite. */
export type PlanLimits = Partial<Record<PlanLimitKey, number>>;

export const PLAN_LIMIT_LABELS: Record<PlanLimitKey, string> = {
  numbers: 'Números de WhatsApp',
  users: 'Usuários',
  contacts: 'Contatos',
  lists: 'Listas',
  templates: 'Modelos de mensagem',
  automations: 'Automações',
  concurrentCampaigns: 'Disparos ao mesmo tempo',
};

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** 1234567 → "R$ 1.234,57". */
export function formatMillis(millis: number): string {
  return BRL.format(Math.round(millis / 10) / 100).replace(/ /g, ' ');
}

/** "12,50" ou "12.5" (reais digitados) → millis. Devolve null se não for um valor válido. */
export function parseReais(input: string): number | null {
  const clean = input
    .trim()
    .replace(/^R\$\s*/i, '')
    .replace(/\./g, '')
    .replace(',', '.');
  if (!/^-?\d+(\.\d{1,3})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 1000);
}

/** Custo estimado de um disparo: destinatários × preço por mensagem do plano. */
export function estimateCampaignCost(recipients: number, messagePriceMillis: number): number {
  return Math.max(0, Math.trunc(recipients)) * Math.max(0, Math.trunc(messagePriceMillis));
}
