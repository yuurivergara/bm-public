import { cx } from '../../components/ui';
import { API_BASE } from '../../lib/api';
import { bubbleTime, formatBytes, statusInfo } from '../../lib/inbox';
import type { InboxMessage } from '../../lib/types';

const mediaUrl = (tenantId: string, id: string) =>
  `${API_BASE}/tenants/${encodeURIComponent(tenantId)}/inbox/media/${id}`;

function Media({ m, tenantId }: { m: InboxMessage; tenantId: string }) {
  const media = m.media;
  if (!media) return null;
  if (media.status !== 'stored') {
    return (
      <p className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-muted">
        {media.status === 'failed' ? 'Mídia indisponível' : 'Baixando o arquivo…'}
      </p>
    );
  }
  const url = mediaUrl(tenantId, media.id);
  if (m.type === 'image' || m.type === 'sticker') {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block">
        <img
          src={url}
          alt={m.body ?? 'Imagem recebida'}
          className={cx(
            'max-h-72 rounded-lg object-cover',
            m.type === 'sticker' ? 'w-32' : 'w-full',
          )}
        />
      </a>
    );
  }
  if (m.type === 'audio') {
    // biome-ignore lint/a11y/useMediaCaption: áudio de voz do cliente, sem legenda disponível
    return <audio controls preload="none" src={url} className="w-full min-w-0 max-w-64" />;
  }
  if (m.type === 'video') {
    // biome-ignore lint/a11y/useMediaCaption: vídeo enviado pelo cliente, sem legenda disponível
    return <video controls preload="metadata" src={url} className="max-h-72 w-full rounded-lg" />;
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="flex min-w-0 items-center gap-3 rounded-lg border border-line bg-canvas/40 px-3 py-2 text-sm hover:bg-subtle"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-subtle text-xs font-semibold text-muted">
        {(media.filename?.split('.').pop() ?? 'doc').slice(0, 4).toUpperCase()}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium text-fg">{media.filename ?? 'Documento'}</span>
        <span className="block text-xs text-muted">{formatBytes(media.size)}</span>
      </span>
    </a>
  );
}

function Content({ m, tenantId }: { m: InboxMessage; tenantId: string }) {
  const p = m.payload;
  if (m.type === 'location' && p.location) {
    const { latitude, longitude, name, address } = p.location;
    return (
      <a
        href={`https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`}
        target="_blank"
        rel="noreferrer"
        className="block rounded-lg border border-line px-3 py-2 text-sm hover:bg-subtle"
      >
        <span className="block font-medium text-fg">📍 {name ?? 'Localização'}</span>
        {address && <span className="block text-xs text-muted">{address}</span>}
        <span className="block text-xs text-accent">Abrir no mapa</span>
      </a>
    );
  }
  if (m.type === 'contacts' && p.contacts) {
    return (
      <ul className="space-y-1 text-sm">
        {p.contacts.map((c, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lista fixa da mensagem
          <li key={i} className="rounded-lg border border-line px-3 py-2">
            <span className="block font-medium text-fg">
              👤 {c.name?.formatted_name ?? 'Contato'}
            </span>
            {c.phones?.[0]?.phone && (
              <span className="text-xs text-muted">{c.phones[0].phone}</span>
            )}
          </li>
        ))}
      </ul>
    );
  }
  if (m.type === 'unsupported') {
    return (
      <p className="text-sm italic text-muted">Mensagem de um tipo que o WhatsApp não repassa</p>
    );
  }
  return (
    <div className="space-y-2">
      <Media m={m} tenantId={tenantId} />
      {m.type === 'interactive' && <p className="text-xs text-muted">Tocou no botão</p>}
      {m.type === 'template' && (
        <p className="text-xs font-medium text-muted">Modelo {p.template?.name}</p>
      )}
      {m.body && <p className="whitespace-pre-wrap break-words text-sm text-fg">{m.body}</p>}
    </div>
  );
}

/** Uma mensagem da conversa (entrada à esquerda, saída à direita, nota ao centro). */
export function MessageBubble({
  m,
  tenantId,
  quoted,
}: {
  m: InboxMessage;
  tenantId: string;
  quoted?: InboxMessage;
}) {
  if (m.direction === 'note' && m.type === 'system') {
    return (
      <p className="mx-auto max-w-md rounded-full bg-subtle px-3 py-1 text-center text-xs text-muted">
        {m.body}
      </p>
    );
  }
  if (m.type === 'reaction') {
    return (
      <p className={cx('text-xs text-muted', m.direction === 'out' ? 'text-right' : '')}>
        {m.body ? `Reagiu com ${m.body}` : 'Removeu a reação'} · {bubbleTime(m.createdAt)}
      </p>
    );
  }
  const out = m.direction === 'out';
  const note = m.direction === 'note';
  const st = statusInfo(m.status);
  return (
    <div className={cx('flex', out || note ? 'justify-end' : 'justify-start')}>
      <div
        className={cx(
          'max-w-[85%] min-w-0 rounded-2xl px-3.5 py-2.5 sm:max-w-[70%]',
          note
            ? 'border border-warn/30 bg-warn-soft'
            : out
              ? 'rounded-br-md bg-accent-soft'
              : 'rounded-bl-md border border-line bg-surface',
          m.status === 'failed' && 'ring-1 ring-danger/40',
        )}
      >
        {note && <p className="mb-1 text-xs font-semibold text-warn">Nota interna</p>}
        {m.payload.campaign && (
          <p className="mb-1.5 text-xs text-muted">
            Resposta ao disparo “{m.payload.campaign.name}”
          </p>
        )}
        {quoted && (
          <p className="mb-1.5 line-clamp-2 border-l-2 border-accent/50 pl-2 text-xs text-muted">
            {quoted.body ?? 'Mídia'}
          </p>
        )}
        <Content m={m} tenantId={tenantId} />
        <p className="mt-1 flex flex-wrap items-center justify-end gap-x-1.5 text-[11px] text-muted">
          {(out || note) && m.sentBy?.name && <span>{m.sentBy.name}</span>}
          <span>{bubbleTime(m.createdAt)}</span>
          {out && (
            <span
              title={st.label}
              className={cx(
                st.tone === 'accent' && 'text-accent',
                st.tone === 'danger' && 'text-danger',
                st.tone === 'warn' && 'text-warn',
              )}
            >
              {st.icon} <span className="sr-only sm:not-sr-only">{st.label}</span>
            </span>
          )}
        </p>
        {m.status === 'uncertain' && m.errorMessage && (
          <p className="mt-1 text-xs text-warn">{m.errorMessage}</p>
        )}
        {m.status === 'failed' && m.errorMessage && (
          <p className="mt-1 text-xs text-danger">{m.errorMessage}</p>
        )}
      </div>
    </div>
  );
}
