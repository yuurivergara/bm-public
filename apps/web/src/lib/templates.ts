/**
 * Modelos de mensagem (templates): variáveis {{1}}, {{2}}…, validação local que espelha a API
 * (apps/api/src/templates) e as regras oficiais da Meta (docs/10-meta-referencia.md §11.2), e a
 * prévia da mensagem com os valores preenchidos.
 */
import type { Template, TemplateComponent, TemplateParams, VariableBinding } from './types';

/** Mesmo padrão da API (templates.service.ts): rótulo de descadastro aceito no botão. */
export const OPT_OUT_LABEL = /sair|parar|pare|stop|cancelar|descadastr|n[ãa]o quero|unsubscribe/i;
export const DEFAULT_OPT_OUT_TEXT = 'Não quero receber';

export const BODY_MAX = 1024;
export const FOOTER_MAX = 60;
export const BUTTON_MAX = 25;
export const NAME_PATTERN = /^[a-z0-9_]{1,512}$/;

const VAR_RE = /\{\{\s*([^}]+?)\s*\}\}/g;

/** Variáveis na ordem em que aparecem, sem repetir: "Oi {{1}}, {{2}} e {{1}}" → ["1","2"]. */
export function extractVariables(text: string): string[] {
  const seen: string[] = [];
  for (const m of text.matchAll(VAR_RE)) {
    const v = m[1] as string;
    if (!seen.includes(v)) seen.push(v);
  }
  return seen;
}

/** Variáveis posicionais ordenadas numericamente ("1","2",…). */
export function positionalVariables(text: string): string[] {
  return extractVariables(text)
    .filter((v) => /^\d+$/.test(v))
    .sort((a, b) => Number(a) - Number(b));
}

export interface TemplateDraft {
  name: string;
  category: 'MARKETING' | 'UTILITY';
  language: string;
  body: string;
  footer: string;
  /** Rótulo do botão de descadastro (resposta rápida). Vazio = sem botão (só utilidade). */
  optOutButton: string;
  examples: Record<string, string>;
}

export type DraftErrors = Partial<Record<keyof TemplateDraft | `example_${string}`, string>>;

export function validateTemplateDraft(d: TemplateDraft): DraftErrors {
  const e: DraftErrors = {};
  if (!d.name) e.name = 'Dê um nome ao modelo.';
  else if (!NAME_PATTERN.test(d.name))
    e.name = 'Use só letras minúsculas, números e _ (sem espaço).';

  const body = d.body.trim();
  if (!body) e.body = 'Escreva o texto da mensagem.';
  else if (d.body.length > BODY_MAX) e.body = `Máximo de ${BODY_MAX} caracteres.`;
  else {
    const vars = extractVariables(body);
    const bad = vars.find((v) => !/^\d+$/.test(v));
    const nums = vars.filter((v) => /^\d+$/.test(v)).map(Number);
    const sorted = [...nums].sort((a, b) => a - b);
    if (bad) e.body = `Variável inválida: {{${bad}}}. Use {{1}}, {{2}}, …`;
    else if (sorted.some((n, i) => n !== i + 1)) {
      e.body = 'As variáveis precisam ser em sequência: {{1}}, {{2}}, {{3}}…';
    } else if (/^\{\{[^}]+\}\}/.test(body) || /\{\{[^}]+\}\}[.!?…\s]*$/.test(body)) {
      e.body = 'A Meta reprova mensagens que começam ou terminam com uma variável. Adicione texto.';
    }
    for (const v of sorted) {
      if (!d.examples[String(v)]?.trim()) {
        e[`example_${v}`] = 'Dê um exemplo (a Meta exige para revisar).';
      }
    }
  }
  if (d.footer.length > FOOTER_MAX) e.footer = `Máximo de ${FOOTER_MAX} caracteres.`;

  const btn = d.optOutButton.trim();
  if (btn.length > BUTTON_MAX) e.optOutButton = `Máximo de ${BUTTON_MAX} caracteres.`;
  else if (d.category === 'MARKETING' && !btn) {
    e.optOutButton = 'Modelos de marketing precisam do botão de descadastro.';
  } else if (d.category === 'MARKETING' && !OPT_OUT_LABEL.test(btn)) {
    e.optOutButton =
      'O texto do botão precisa deixar claro o descadastro (ex.: “Não quero receber”).';
  }
  return e;
}

/** Corpo da requisição POST /tenants/:id/templates. */
export function buildTemplatePayload(d: TemplateDraft, wabaId: string) {
  const vars = positionalVariables(d.body);
  const components: TemplateComponent[] = [
    {
      type: 'BODY',
      text: d.body.trim(),
      ...(vars.length
        ? { example: { body_text: [vars.map((v) => (d.examples[v] ?? '').trim())] } }
        : {}),
    },
  ];
  if (d.footer.trim()) components.push({ type: 'FOOTER', text: d.footer.trim() });
  if (d.optOutButton.trim()) {
    components.push({
      type: 'BUTTONS',
      buttons: [{ type: 'QUICK_REPLY', text: d.optOutButton.trim() }],
    });
  }
  return {
    wabaId,
    name: d.name,
    language: d.language,
    category: d.category,
    parameterFormat: 'POSITIONAL' as const,
    components,
  };
}

const comp = (t: Pick<Template, 'components'>, type: string) =>
  t.components.find((c) => String(c.type).toUpperCase() === type);

export const templateBody = (t: Pick<Template, 'components'>) => comp(t, 'BODY')?.text ?? '';
export const templateFooter = (t: Pick<Template, 'components'>) => comp(t, 'FOOTER')?.text ?? '';
export const templateHeader = (t: Pick<Template, 'components'>) => {
  const h = comp(t, 'HEADER');
  return h && (h.format ?? 'TEXT').toUpperCase() === 'TEXT' ? (h.text ?? '') : '';
};
export const templateButtons = (t: Pick<Template, 'components'>) =>
  (comp(t, 'BUTTONS')?.buttons ?? []).map((b) => b.text);

/** Substitui {{n}} pelos valores; variável sem valor fica visível como [variável n]. */
export function renderTemplate(text: string, values: Record<string, string | undefined>): string {
  return text.replace(VAR_RE, (_m, v: string) => {
    const val = values[v];
    return val?.trim() ? val : `[variável ${v}]`;
  });
}

export interface SampleContact {
  name: string | null;
  attributes: Record<string, string>;
}

/** Valor que um contato daria para cada variável, conforme a escolha do usuário. */
export function resolveBinding(binding: VariableBinding | undefined, contact?: SampleContact) {
  if (!binding) return undefined;
  if (binding.source === 'fixed') return binding.value ?? '';
  if (!contact) return undefined;
  if (binding.source === 'name') return contact.name ?? '';
  return binding.value ? (contact.attributes[binding.value] ?? '') : '';
}

/** Problemas no preenchimento das variáveis de um disparo (vazio = pode seguir). */
export function bindingErrors(vars: string[], bindings: Record<string, VariableBinding>) {
  const errors: Record<string, string> = {};
  for (const v of vars) {
    const b = bindings[v];
    if (!b) errors[v] = 'Escolha o que vai nesta variável.';
    else if (b.source === 'fixed' && !b.value?.trim()) errors[v] = 'Escreva o texto fixo.';
    else if (b.source === 'attribute' && !b.value) errors[v] = 'Escolha a coluna da planilha.';
  }
  return errors;
}

export type HeaderMedia = 'image' | 'video' | 'document';

export interface TemplateNeeds {
  headerMedia: HeaderMedia | null;
  /** Botões de link com variável: posição, rótulo e o link com {{1}}. */
  urlButtons: { index: number; text: string; url: string }[];
  copyCode: number | null;
  /** Por que o modelo ainda não pode ir numa campanha (mesma regra do servidor). */
  unsupported?: string;
}

const HAS_VAR = /\{\{\s*[A-Za-z0-9_]+\s*\}\}/;

/** O que o modelo pede além das variáveis do corpo (espelha a análise do servidor). */
export function templateNeeds(t: Pick<Template, 'components' | 'category'>): TemplateNeeds {
  const out: TemplateNeeds = { headerMedia: null, urlButtons: [], copyCode: null };
  const has = (type: string) => t.components.some((c) => String(c.type).toUpperCase() === type);
  const header = comp(t, 'HEADER');
  const format = String(header?.format ?? 'TEXT').toUpperCase();
  if (String(t.category ?? '').toUpperCase() === 'AUTHENTICATION')
    out.unsupported = 'Modelos de autenticação não são usados em campanhas';
  else if (has('CAROUSEL')) out.unsupported = 'Carrossel ainda não é suportado nas campanhas';
  else if (has('LIMITED_TIME_OFFER'))
    out.unsupported = 'Oferta por tempo limitado ainda não é suportada nas campanhas';
  else if (header && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(format))
    out.headerMedia = format.toLowerCase() as HeaderMedia;
  else if (header && format !== 'TEXT')
    out.unsupported = `Cabeçalho do tipo ${format} ainda não é suportado nas campanhas`;
  else if (header?.text && HAS_VAR.test(header.text))
    out.unsupported = 'Cabeçalho com variável ainda não é suportado nas campanhas';
  if (out.unsupported) return out;
  (comp(t, 'BUTTONS')?.buttons ?? []).forEach((b, i) => {
    const type = String(b.type).toUpperCase();
    if (type === 'URL' && b.url && HAS_VAR.test(b.url))
      out.urlButtons.push({ index: i, text: b.text, url: b.url });
    else if (type === 'COPY_CODE') out.copyCode = i;
    else if (!['QUICK_REPLY', 'URL', 'PHONE_NUMBER'].includes(type))
      out.unsupported ??= `Botão do tipo ${type} ainda não é suportado nas campanhas`;
  });
  return out;
}

/** Junta o que dois modelos (A/B) pedem. */
export function mergeNeeds(a: TemplateNeeds, b?: TemplateNeeds): TemplateNeeds {
  if (!b) return a;
  const urls = new Map([...a.urlButtons, ...b.urlButtons].map((u) => [u.index, u]));
  return {
    headerMedia: a.headerMedia ?? b.headerMedia,
    urlButtons: [...urls.values()].sort((x, y) => x.index - y.index),
    copyCode: a.copyCode ?? b.copyCode,
  };
}

const MEDIA_NAME: Record<HeaderMedia, string> = {
  image: 'da imagem',
  video: 'do vídeo',
  document: 'do documento',
};
export const mediaName = (m: HeaderMedia) => MEDIA_NAME[m];

/** Erros dos parâmetros do modelo, por campo (mesmas chaves do servidor). */
export function paramsErrors(n: TemplateNeeds, p: TemplateParams): Record<string, string> {
  const e: Record<string, string> = {};
  if (n.headerMedia) {
    const link = p.headerMediaLink?.trim() ?? '';
    if (!link) e.headerMediaLink = `Informe o link ${mediaName(n.headerMedia)}.`;
    else if (!/^https:\/\/\S+\.\S+/.test(link))
      e.headerMediaLink = 'Use um link que comece com https://';
  }
  for (const u of n.urlButtons) {
    const b = p.buttonUrl?.[String(u.index)];
    if (!b || (b.source !== 'name' && !b.value?.trim()))
      e[`buttonUrl.${u.index}`] = 'Escolha o que vai no fim do link.';
  }
  if (n.copyCode !== null) {
    const c = p.couponCode?.trim() ?? '';
    if (!c) e.couponCode = 'Informe o código do cupom.';
    else if (c.length > 20) e.couponCode = 'Até 20 caracteres.';
  }
  return e;
}
