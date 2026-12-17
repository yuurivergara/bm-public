import type { CampaignTemplateParams, CampaignVariable } from '@bm/db';

/**
 * Análise de templates para envio. Confirmado na doc oficial (docs/10 §12 e §12.1): variáveis no
 * corpo, mídia no cabeçalho (imagem, vídeo ou documento, por link), botão de link com variável e
 * botão de copiar código. Variável no cabeçalho de texto, carrossel e oferta por tempo limitado
 * ainda não têm o envio validado e são recusados com motivo claro.
 */

interface Component {
  type?: string;
  format?: string;
  text?: string;
  buttons?: { type?: string; text?: string; url?: string }[];
}

export type HeaderMedia = 'image' | 'video' | 'document';

/** Parâmetros do disparo além das variáveis do corpo (f1-07). */
export type TemplateParams = CampaignTemplateParams;

export interface TemplateAnalysis {
  body: string;
  /** Placeholders do corpo em ordem: "1","2"… (posicional) ou nomes (nomeado). */
  placeholders: string[];
  named: boolean;
  /** Mídia exigida no cabeçalho, se houver. */
  headerMedia: HeaderMedia | null;
  /** Índices (posição entre os botões) dos botões de link com variável. */
  urlButtons: number[];
  /** Índice do botão de copiar código, se houver. */
  copyCode: number | null;
  /** Motivo, em português, de o template não poder ser usado em campanha ainda. */
  unsupported?: string;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

export function analyzeTemplate(
  components: unknown,
  parameterFormat: string | null | undefined,
  category?: string | null,
): TemplateAnalysis {
  const list = (Array.isArray(components) ? components : []) as Component[];
  const byType = (t: string) => list.filter((c) => String(c.type).toUpperCase() === t);
  const body = byType('BODY')[0]?.text ?? '';
  const named = String(parameterFormat ?? '').toUpperCase() === 'NAMED';
  const found = [...body.matchAll(PLACEHOLDER)].map((m) => m[1] as string);
  const unique = [...new Set(found)];
  const placeholders = named ? unique : unique.sort((a, b) => Number(a) - Number(b));

  let unsupported: string | undefined;
  let headerMedia: HeaderMedia | null = null;
  const urlButtons: number[] = [];
  let copyCode: number | null = null;
  const header = byType('HEADER')[0];
  const format = String(header?.format ?? 'TEXT').toUpperCase();
  if (String(category ?? '').toUpperCase() === 'AUTHENTICATION') {
    unsupported = 'Modelos de autenticação (código) não são usados em campanhas';
  } else if (byType('CAROUSEL').length) {
    unsupported = 'Modelos em carrossel ainda não são suportados nas campanhas';
  } else if (byType('LIMITED_TIME_OFFER').length) {
    unsupported = 'Ofertas por tempo limitado ainda não são suportadas nas campanhas';
  } else if (header && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(format)) {
    headerMedia = format.toLowerCase() as HeaderMedia;
  } else if (header && format !== 'TEXT') {
    unsupported = `Cabeçalho do tipo ${format} ainda não é suportado nas campanhas`;
  } else if (header?.text && PLACEHOLDER.test(header.text)) {
    unsupported = 'Cabeçalho com variável ainda não é suportado nas campanhas';
  }
  PLACEHOLDER.lastIndex = 0;
  if (!unsupported) {
    const buttons = byType('BUTTONS').flatMap((c) => c.buttons ?? []);
    buttons.forEach((b, i) => {
      const type = String(b.type).toUpperCase();
      if (type === 'URL' && b.url && /\{\{/.test(b.url)) urlButtons.push(i);
      else if (type === 'COPY_CODE') copyCode = i;
      else if (!['QUICK_REPLY', 'URL', 'PHONE_NUMBER'].includes(type)) {
        unsupported ??= `Botão do tipo ${type} ainda não é suportado nas campanhas`;
      }
    });
  }
  return { body, placeholders, named, headerMedia, urlButtons, copyCode, unsupported };
}

const MEDIA_LABEL: Record<HeaderMedia, string> = {
  image: 'a imagem',
  video: 'o vídeo',
  document: 'o documento',
};

/** O que falta nos parâmetros do disparo para este modelo (por campo; vazio = ok). */
export function paramsErrors(a: TemplateAnalysis, p: TemplateParams): Record<string, string> {
  const e: Record<string, string> = {};
  if (a.headerMedia && !p.headerMediaLink) {
    e.headerMediaLink = `Informe o link d${MEDIA_LABEL[a.headerMedia].slice(1)} do cabeçalho`;
  }
  for (const i of a.urlButtons) {
    const b = p.buttonUrl?.[String(i)];
    if (!b || (b.source !== 'name' && !b.value)) {
      e[`buttonUrl.${i}`] = 'Informe o que vai no fim do link do botão';
    }
  }
  if (a.copyCode !== null && !p.couponCode) e.couponCode = 'Informe o código do cupom';
  return e;
}

export interface ContactData {
  name: string | null;
  attributes: Record<string, unknown> | null;
}

/** A Meta recusa parâmetros com quebra de linha, tab ou mais de 4 espaços seguidos. */
function clean(v: string): string {
  return v
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, 1024);
}

export function resolveValue(v: CampaignVariable | undefined, contact: ContactData): string {
  if (!v) return '';
  let raw = '';
  if (v.source === 'name') raw = contact.name ?? '';
  else if (v.source === 'attribute') {
    const a = contact.attributes?.[v.value ?? ''];
    raw = a === null || a === undefined ? '' : String(a);
  } else raw = v.value ?? '';
  const value = clean(raw);
  return value || clean(v.fallback ?? '');
}

export type SendButton =
  | { subType: 'url'; index: number; text: string }
  | { subType: 'copy_code'; index: number; couponCode: string };

export type ResolvedParams =
  | {
      ok: true;
      params: { name?: string; text: string }[];
      header?: { type: HeaderMedia; link: string };
      buttons: SendButton[];
    }
  | { ok: false; reason: string };

export function resolveParams(
  analysis: TemplateAnalysis,
  variables: Record<string, CampaignVariable>,
  contact: ContactData,
  extra: TemplateParams = {},
): ResolvedParams {
  const params: { name?: string; text: string }[] = [];
  for (const p of analysis.placeholders) {
    const text = resolveValue(variables[p], contact);
    if (!text) return { ok: false, reason: `variável {{${p}}} vazia para este contato` };
    params.push(analysis.named ? { name: p, text } : { text });
  }
  const missing = Object.values(paramsErrors(analysis, extra))[0];
  if (missing) return { ok: false, reason: missing };
  const buttons: SendButton[] = [];
  for (const i of analysis.urlButtons) {
    const text = resolveValue(extra.buttonUrl?.[String(i)], contact);
    if (!text) return { ok: false, reason: 'fim do link do botão vazio para este contato' };
    // a Meta pede percent-encoding no valor do botão de link (docs/10 §12)
    buttons.push({ subType: 'url', index: i, text: encodeURIComponent(text) });
  }
  if (analysis.copyCode !== null && extra.couponCode) {
    buttons.push({ subType: 'copy_code', index: analysis.copyCode, couponCode: extra.couponCode });
  }
  // ⚠️ `filename` do documento não está confirmado na doc lida: não enviamos
  const header =
    analysis.headerMedia && extra.headerMediaLink
      ? { type: analysis.headerMedia, link: extra.headerMediaLink }
      : undefined;
  return { ok: true, params, header, buttons };
}

/** Texto final da mensagem (prévia no painel). */
export function renderBody(analysis: TemplateAnalysis, values: Record<string, string>): string {
  return analysis.body.replace(PLACEHOLDER, (_, key: string) => values[key] ?? `{{${key}}}`);
}
