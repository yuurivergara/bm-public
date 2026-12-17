import { useEffect, useState } from 'react';
import { TIERS } from '../content';

const COLS = 16;
const ROWS = 12;
const STEP_MS = 2600;
const LAST = TIERS.length - 1;

/**
 * Onda de cada contato: distância até a origem (canto inferior esquerdo, onde está o número),
 * repartida em faixas. A onda 0 é sempre a primeira; a última só acende no "ilimitado".
 */
const DOTS = Array.from({ length: COLS * ROWS }, (_, i) => {
  const x = i % COLS;
  const y = Math.floor(i / COLS);
  const dist = Math.hypot(x / (COLS - 1), (ROWS - 1 - y) / (ROWS - 1)) / Math.SQRT2;
  // faixas que crescem como os níveis: poucas pessoas no começo, quase todas no fim
  const wave = dist < 0.16 ? 0 : dist < 0.36 ? 1 : dist < 0.58 ? 2 : dist < 0.8 ? 3 : 4;
  // atraso dentro da onda: o brilho corre de perto para longe
  const delay = Math.round((dist * 900) % 900);
  return { key: i, wave, delay };
});

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

/**
 * Cena do hero: a rampa oficial de limite da Meta. A cada passo, uma onda de mensagens sai do
 * número e o limite sobe um nível, até o ilimitado. Ilustração (não são dados reais).
 */
export function RampScene() {
  const reduced = usePrefersReducedMotion();
  const [phase, setPhase] = useState(1);

  useEffect(() => {
    if (reduced) {
      setPhase(LAST);
      return;
    }
    let current = 1;
    const id = window.setInterval(() => {
      // segura o "ilimitado" por um passo a mais antes de recomeçar
      current = current > LAST ? 0 : current + 1;
      setPhase(Math.min(current, LAST));
    }, STEP_MS);
    return () => window.clearInterval(id);
  }, [reduced]);

  const tier = TIERS[phase] ?? TIERS[0];

  return (
    <figure
      className="ramp"
      aria-label="Ilustração: o limite oficial sobe de 250 até ilimitado conforme você envia com boa qualidade"
    >
      <div className="ramp-stage" aria-hidden="true">
        <ol className="ramp-ladder">
          {TIERS.map((t, i) => (
            <li
              key={t.label}
              className="ramp-step"
              data-state={i < phase ? 'passed' : i === phase ? 'current' : 'next'}
              style={{ ['--i' as string]: i }}
            >
              <span className="tabular">{t.label}</span>
            </li>
          ))}
        </ol>
        <div className="ramp-field" style={{ gridTemplateColumns: `repeat(${COLS}, 1fr)` }}>
          {DOTS.map((d) => (
            <span
              key={d.key}
              className="ramp-dot"
              data-on={d.wave <= phase ? 'true' : undefined}
              style={{ animationDelay: `${d.delay}ms` }}
            />
          ))}
          <span className="ramp-origin" />
        </div>
      </div>
      <figcaption className="ramp-caption">
        <span className="ramp-caption-label">Pessoas por dia, limite oficial</span>
        <span className="ramp-caption-value tabular" aria-live="off">
          {tier.label}
        </span>
      </figcaption>
    </figure>
  );
}
