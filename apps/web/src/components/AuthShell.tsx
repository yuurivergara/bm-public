import { Wordmark } from '@bm/ui';
import type { ReactNode } from 'react';

const TIERS = ['250', '2 mil', '10 mil', '100 mil', 'Ilimitado'];

/**
 * Moldura das telas de acesso. No computador, à esquerda, a rampa oficial (o mesmo motivo do
 * site, parada); no celular, só o logo e o formulário.
 */
export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <aside
        className="relative hidden overflow-hidden border-r border-line bg-surface lg:flex lg:flex-col lg:justify-between lg:p-12"
        aria-hidden="true"
      >
        <div className="pointer-events-none absolute -left-40 -top-40 size-[640px] rounded-full bg-[radial-gradient(closest-side,rgb(109_77_255/0.22),transparent_70%)]" />
        <a href="/" className="relative w-fit" tabIndex={-1}>
          <Wordmark size={30} />
        </a>
        <div className="relative space-y-8">
          <p className="font-display max-w-[14ch] text-4xl font-extrabold leading-[1.05] text-fg xl:text-5xl">
            Disparo pela porta da frente.
          </p>
          <ol className="flex flex-col-reverse gap-3 border-l-2 border-line pl-5">
            {TIERS.map((t, i) => (
              <li
                key={t}
                className={
                  i < 2
                    ? 'tabular text-sm font-semibold text-ok'
                    : i === 2
                      ? 'tabular text-sm font-semibold text-accent'
                      : 'tabular text-sm text-muted'
                }
              >
                {t}
              </li>
            ))}
          </ol>
        </div>
        <p className="relative text-sm text-muted">API oficial do WhatsApp Business.</p>
      </aside>

      <main className="flex min-h-dvh flex-col px-5 py-8 sm:px-10 lg:min-h-0 lg:justify-center lg:py-16">
        <a href="/" className="mb-10 w-fit lg:hidden">
          <Wordmark size={28} />
        </a>
        <div className="mx-auto w-full max-w-md space-y-7">
          <div className="space-y-2">
            <h1 className="font-display text-3xl font-extrabold leading-tight text-fg sm:text-4xl">
              {title}
            </h1>
            {subtitle ? <p className="text-muted">{subtitle}</p> : null}
          </div>
          {children}
          {footer ? (
            <div className="border-t border-line pt-5 text-sm text-muted">{footer}</div>
          ) : null}
        </div>
      </main>
    </div>
  );
}

/** Campo de código de 6 números (e-mail ou autenticador). */
export const codeInputProps = {
  inputMode: 'numeric' as const,
  autoComplete: 'one-time-code',
  pattern: '\\d{6}',
  maxLength: 6,
  required: true,
  className: 'h-14 text-center font-mono text-2xl tracking-[0.5em]',
};
export const onlyDigits = (v: string) => v.replace(/\D/g, '').slice(0, 6);
