import { cx } from './ui';

/** Balão de mensagem para pré-visualizar o modelo (neutro, sem imitar a marca do WhatsApp). */
export function MessagePreview({
  header,
  media,
  body,
  footer,
  buttons = [],
  className,
}: {
  header?: string;
  /** Mídia do cabeçalho: mostra um espaço reservado (o arquivo vem do link no envio). */
  media?: 'image' | 'video' | 'document' | null;
  body: string;
  footer?: string;
  buttons?: string[];
  className?: string;
}) {
  return (
    <div className={cx('rounded-2xl bg-subtle p-4', className)}>
      <div className="max-w-sm rounded-2xl rounded-tl-sm border border-line bg-surface px-3.5 py-2.5 text-sm shadow-xs">
        {media && (
          <div className="-mx-1.5 -mt-0.5 mb-2 grid h-28 place-items-center rounded-xl border border-dashed border-line bg-subtle text-xs text-muted">
            {media === 'image' ? 'Imagem' : media === 'video' ? 'Vídeo' : 'Documento'} do cabeçalho
          </div>
        )}
        {header && <p className="mb-1 font-semibold text-fg">{header}</p>}
        <p className="whitespace-pre-wrap break-words text-fg">{body || '…'}</p>
        {footer && <p className="mt-1.5 text-xs text-muted">{footer}</p>}
        {buttons.length > 0 && (
          <div className="-mx-3.5 mt-2.5 divide-y divide-line border-t border-line">
            {buttons.map((b) => (
              <p key={b} className="py-2 text-center text-sm font-medium text-accent">
                {b}
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
