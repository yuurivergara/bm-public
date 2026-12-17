import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { IconChat } from '../../components/icons';
import { Button, cx } from '../../components/ui';
import { useAuth } from '../../lib/auth';
import { useInboxStream } from '../../lib/inbox-stream';
import { connectedPhones, useAssets } from '../../lib/queries';
import type { ConversationFilter } from '../../lib/types';
import { ConversationList } from './ConversationList';
import { ConversationThread } from './ConversationThread';
import { QuickRepliesModal } from './QuickRepliesModal';

function NotifyButton() {
  const [perm, setPerm] = useState(() =>
    typeof Notification === 'undefined' ? 'denied' : Notification.permission,
  );
  if (perm !== 'default') return null;
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => void Notification.requestPermission().then(setPerm)}
    >
      Avisar de mensagens novas
    </Button>
  );
}

/**
 * Caixa de entrada. Computador: lista e conversa lado a lado. Celular e tablet: uma coluna, a
 * conversa em endereço próprio com "Voltar".
 */
export function InboxPage({
  tenantId,
  basePath,
  embedded,
}: {
  tenantId: string;
  basePath: string;
  embedded?: boolean;
}) {
  const { conversationId = '' } = useParams();
  const { kind } = useAuth();
  const [filter, setFilter] = useState<ConversationFilter>('all');
  const [q, setQ] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [quick, setQuick] = useState(false);
  const assets = useAssets(tenantId);
  const phones = connectedPhones(assets.data).map((p) => ({
    id: p.id,
    label: p.displayPhoneNumber ?? p.verifiedName ?? p.id,
  }));
  useInboxStream(tenantId, kind === 'platform');

  return (
    <div
      className={cx(
        'flex flex-col',
        embedded
          ? 'h-[75dvh] min-h-[520px]'
          : 'h-[calc(100dvh-12.5rem)] min-h-[440px] lg:h-[calc(100dvh-4rem)]',
      )}
    >
      <div
        className={cx(
          'mb-3 flex flex-wrap items-center justify-between gap-2',
          conversationId && 'max-lg:hidden',
        )}
      >
        {!embedded && <h1 className="text-2xl font-semibold tracking-tight text-fg">Conversas</h1>}
        <div className="flex flex-wrap gap-1">
          <NotifyButton />
          <Button size="sm" variant="secondary" onClick={() => setQuick(true)}>
            Respostas rápidas
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 overflow-hidden rounded-2xl border border-line bg-surface">
        <div
          className={cx(
            'min-h-0 w-full border-line lg:w-[340px] lg:shrink-0 lg:border-r',
            conversationId && 'max-lg:hidden',
          )}
        >
          <ConversationList
            tenantId={tenantId}
            filter={filter}
            setFilter={setFilter}
            q={q}
            setQ={setQ}
            phoneNumberId={phoneNumberId}
            setPhoneNumberId={setPhoneNumberId}
            phones={phones}
            hrefOf={(id) => `${basePath}/${id}`}
          />
        </div>
        <div className={cx('min-h-0 min-w-0 flex-1', !conversationId && 'max-lg:hidden')}>
          {conversationId ? (
            <ConversationThread
              key={conversationId}
              tenantId={tenantId}
              conversationId={conversationId}
              backTo={basePath}
            />
          ) : (
            <div className="grid h-full place-items-center p-8 text-center">
              <div className="space-y-2">
                <IconChat className="mx-auto size-8 text-muted" />
                <p className="text-base font-medium text-fg">Escolha uma conversa</p>
                <p className="max-w-xs text-sm text-muted">
                  As mensagens que chegam no seu WhatsApp aparecem na lista, em tempo real.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
      <QuickRepliesModal tenantId={tenantId} open={quick} onClose={() => setQuick(false)} />
    </div>
  );
}
