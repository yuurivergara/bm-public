import { useEffect, useState } from 'react';
import { CONTACT_EMAIL, LINKS } from '../content';

export interface PublicPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  priceMillis: number;
  messagePriceMillis: number;
  aiCreditsMonthly: number;
  limits: Partial<Record<string, number>>;
}

const LIMIT_LABELS: Record<string, [string, string]> = {
  numbers: ['número de WhatsApp', 'números de WhatsApp'],
  users: ['usuário', 'usuários'],
  contacts: ['contato', 'contatos'],
  lists: ['lista', 'listas'],
  templates: ['modelo de mensagem', 'modelos de mensagem'],
  automations: ['automação', 'automações'],
  concurrentCampaigns: ['disparo ao mesmo tempo', 'disparos ao mesmo tempo'],
};

const INT = new Intl.NumberFormat('pt-BR');
/** Milésimos de real → "R$ 197,00". Com `precise`, mostra a 3ª casa quando existe ("R$ 0,085"). */
export function money(millis: number, precise = false): string {
  const digits = precise && millis % 10 !== 0 ? 3 : 2;
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
    .format(millis / 1000)
    .replace(/\u00a0/g, ' ');
}

export function planLines(plan: PublicPlan): string[] {
  const lines = Object.entries(plan.limits)
    .filter(([k, v]) => LIMIT_LABELS[k] && typeof v === 'number')
    .map(([k, v]) => {
      const [one, many] = LIMIT_LABELS[k] as [string, string];
      return `Até ${INT.format(v as number)} ${v === 1 ? one : many}`;
    });
  lines.push(`${money(plan.messagePriceMillis, true)} por mensagem enviada`);
  if (plan.aiCreditsMonthly > 0)
    lines.push(`${INT.format(plan.aiCreditsMonthly)} créditos de IA por mês`);
  return lines;
}

type State = { kind: 'loading' } | { kind: 'ready'; plans: PublicPlan[] } | { kind: 'empty' };

export function Pricing({ initial }: { initial?: PublicPlan[] }) {
  const [state, setState] = useState<State>(
    initial
      ? initial.length
        ? { kind: 'ready', plans: initial }
        : { kind: 'empty' }
      : { kind: 'loading' },
  );

  useEffect(() => {
    if (initial) return;
    let alive = true;
    fetch('/api/v1/public/plans')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body: { data: PublicPlan[] }) => {
        if (alive)
          setState(body.data.length ? { kind: 'ready', plans: body.data } : { kind: 'empty' });
      })
      .catch(() => alive && setState({ kind: 'empty' }));
    return () => {
      alive = false;
    };
  }, [initial]);

  return (
    <section id="planos" className="section" aria-labelledby="pricing-title">
      <div className="wrap">
        <h2 id="pricing-title" className="display h2 narrow">
          Planos
        </h2>
        <p className="lead narrow">
          Você paga o plano por mês e coloca saldo na carteira; cada mensagem enviada desconta do
          saldo. As tarifas da Meta são cobradas pela Meta, direto na sua conta do WhatsApp
          Business.
        </p>
        {state.kind === 'loading' ? (
          <div className="plans" aria-busy="true">
            <div className="plan plan-skeleton" />
            <div className="plan plan-skeleton" />
            <div className="plan plan-skeleton" />
          </div>
        ) : state.kind === 'empty' ? (
          <div className="plans-empty">
            <p>
              Estamos fechando os valores com os primeiros clientes. Crie sua conta e fale com a
              gente para combinar o plano da sua operação.
            </p>
            <div className="hero-actions">
              <a href={LINKS.signup} className="btn btn-primary">
                Criar minha conta
              </a>
              <a href={`mailto:${CONTACT_EMAIL}`} className="btn btn-ghost">
                Falar com a gente
              </a>
            </div>
          </div>
        ) : (
          <ul className="plans">
            {state.plans.map((p) => (
              <li key={p.id} className="plan">
                <h3 className="h3">{p.name}</h3>
                {p.description ? <p className="muted">{p.description}</p> : null}
                <p className="plan-price">
                  <span className="display tabular">{money(p.priceMillis)}</span>
                  <span className="muted"> por mês</span>
                </p>
                <ul className="plan-lines">
                  {planLines(p).map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                </ul>
                <a
                  href={`${LINKS.signup}?plano=${encodeURIComponent(p.code)}`}
                  className="btn btn-primary"
                >
                  Começar com o {p.name}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
