/** Textos e links do site num lugar só (fácil de revisar). */
export const LINKS = {
  signup: '/app/cadastro',
  login: '/app/login',
  terms: '/termos',
  privacy: '/privacidade',
} as const;

/** ⚠️ Confirmar que a caixa existe antes de publicar (ver docs/05 §7). */
export const CONTACT_EMAIL = 'contato@vendra.comano.com.br';

/** Níveis oficiais de limite de mensagens da Meta (docs/10 §5). */
export const TIERS = [
  { value: 250, label: '250' },
  { value: 2_000, label: '2 mil' },
  { value: 10_000, label: '10 mil' },
  { value: 100_000, label: '100 mil' },
  { value: Number.POSITIVE_INFINITY, label: 'Ilimitado' },
] as const;

export const SITE = {
  title: 'Vendra: disparo em massa pela API oficial do WhatsApp',
  description:
    'Campanhas de WhatsApp pela API oficial da Meta, para infoprodutores e e-commerce. Conecte pelo Facebook, suba seus contatos e dispare com modelos aprovados, sem chip e sem gambiarra.',
};
