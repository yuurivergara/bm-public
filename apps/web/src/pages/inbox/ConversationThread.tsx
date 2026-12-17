import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconBack } from '../../components/icons';
import { Alert, Badge, Button, cx, ErrorAlert, Loading } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatPhone } from '../../lib/format';
import { contactName, windowState } from '../../lib/inbox';
import { inboxKeys, useConversation, useInboxMessages } from '../../lib/queries';
import type { Conversation, InboxMessage } from '../../lib/types';
import { Composer } from './Composer';
import { MessageBubble } from './MessageBubble';

const base = (tenantId: string, id: string) =>
  `/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${id}`;

function Header({
  tenantId,
  conv,
  backTo,
}: {
  tenantId: string;
  conv: Conversation;
  backTo: string;
}) {
  const { me, can } = useAuth();
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: inboxKeys.all(tenantId) });
  const assign = useMutation({
    mutationFn: (userId: string | null) =>
      api.put(`${base(tenantId, conv.id)}/assignee`, { userId }),
    onSuccess: done,
  });
  const status = useMutation({
    mutationFn: (to: 'close' | 'reopen') => api.post(`${base(tenantId, conv.id)}/${to}`),
    onSuccess: done,
  });
  const mine = conv.assignee?.id === me?.user.id;
  const canReply = can('inbox.reply');
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-3 py-3 sm:px-4">
      <Link
        to={backTo}
        aria-label="Voltar para as conversas"
        className="-ml-1 flex size-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg lg:hidden"
      >
        <IconBack className="size-5" />
      </Link>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-semibold text-fg">{contactName(conv)}</h2>
        <p className="truncate text-xs text-muted">
          {conv.waPhone ? formatPhone(`+${conv.waPhone}`) : (conv.waUserId ?? '')}
          {conv.phoneNumber.displayPhone && <> · para {conv.phoneNumber.displayPhone}</>}
        </p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        {conv.assignee ? (
          <Badge tone={mine ? 'accent' : 'neutral'}>
            {mine ? 'Com você' : `Com ${conv.assignee.name ?? 'alguém'}`}
          </Badge>
        ) : (
          <Badge>Sem atendente</Badge>
        )}
        {canReply && !mine && (
          <Button
            size="sm"
            variant="secondary"
            loading={assign.isPending}
            onClick={() => assign.mutate(me?.user.id ?? null)}
            disabled={!!conv.assignee && !can('inbox.manage')}
          >
            Pegar para mim
          </Button>
        )}
        {canReply && mine && (
          <Button
            size="sm"
            variant="ghost"
            loading={assign.isPending}
            onClick={() => assign.mutate(null)}
          >
            Soltar
          </Button>
        )}
        {canReply && (
          <Button
            size="sm"
            variant="secondary"
            loading={status.isPending}
            onClick={() => status.mutate(conv.status === 'open' ? 'close' : 'reopen')}
          >
            {conv.status === 'open' ? 'Encerrar' : 'Reabrir'}
          </Button>
        )}
      </div>
      {(assign.error || status.error) && (
        <div className="w-full">
          <Alert tone="danger">{errorMessage(assign.error ?? status.error)}</Alert>
        </div>
      )}
    </div>
  );
}

/** Conversa aberta: cabeçalho, mensagens (com as mais antigas sob demanda) e o campo de resposta. */
export function ConversationThread({
  tenantId,
  conversationId,
  backTo,
}: {
  tenantId: string;
  conversationId: string;
  backTo: string;
}) {
  const conv = useConversation(tenantId, conversationId);
  const msgs = useInboxMessages(tenantId, conversationId);
  const { can } = useAuth();
  const qc = useQueryClient();
  const [replyTo, setReplyTo] = useState<InboxMessage | undefined>();
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());

  // relógio da janela de 24 h
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const list = useMemo(
    () => [...(msgs.data?.pages ?? [])].reverse().flatMap((p) => p.data),
    [msgs.data],
  );
  const byWamid = useMemo(
    () => new Map(list.filter((m) => m.wamid).map((m) => [m.wamid, m])),
    [list],
  );
  const lastId = list[list.length - 1]?.id;

  // marca como lida ao abrir e quando chega mensagem nova
  const unread = conv.data?.unreadCount ?? 0;
  useEffect(() => {
    if (!unread) return;
    void api
      .post(`${base(tenantId, conversationId)}/read`)
      .then(() => qc.invalidateQueries({ queryKey: ['inbox', tenantId, 'summary'] }));
  }, [tenantId, conversationId, unread, qc]);

  // desce até a última mensagem quando chega uma nova
  // biome-ignore lint/correctness/useExhaustiveDependencies: rola só quando muda a última mensagem
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId]);

  if (conv.isPending) return <Loading />;
  if (conv.error) return <ErrorAlert error={conv.error} retry={() => conv.refetch()} />;
  const c = conv.data;
  const win = windowState(c.windowEndsAt, now);

  return (
    <section aria-label={`Conversa com ${contactName(c)}`} className="flex h-full min-h-0 flex-col">
      <Header tenantId={tenantId} conv={c} backTo={backTo} />
      <div
        className={cx(
          'border-b border-line px-4 py-1.5 text-xs',
          win.open ? 'text-ok' : 'bg-warn-soft text-warn',
        )}
      >
        {win.label}
      </div>
      <div
        ref={scroller}
        className="min-h-0 flex-1 space-y-2.5 overflow-y-auto bg-canvas px-3 py-4 sm:px-5"
      >
        {msgs.hasNextPage && (
          <div className="text-center">
            <Button
              size="sm"
              variant="ghost"
              loading={msgs.isFetchingNextPage}
              onClick={() => msgs.fetchNextPage()}
            >
              Ver mensagens anteriores
            </Button>
          </div>
        )}
        {msgs.isPending && <Loading />}
        {msgs.error && <ErrorAlert error={msgs.error} retry={() => msgs.refetch()} />}
        {list.map((m) => (
          <div key={m.id} className="group">
            <MessageBubble
              m={m}
              tenantId={tenantId}
              quoted={m.replyToWamid ? byWamid.get(m.replyToWamid) : undefined}
            />
            {m.direction === 'in' && win.open && can('inbox.reply') && m.wamid && (
              <button
                type="button"
                onClick={() => setReplyTo(m)}
                className="ml-2 text-[11px] text-muted opacity-100 hover:text-accent sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
              >
                Responder citando
              </button>
            )}
          </div>
        ))}
      </div>
      {can('inbox.reply') ? (
        <Composer
          tenantId={tenantId}
          conv={c}
          windowOpen={win.open}
          replyTo={replyTo}
          onClearReply={() => setReplyTo(undefined)}
        />
      ) : (
        <p className="border-t border-line px-4 py-3 text-sm text-muted">
          Seu acesso é só de leitura nesta caixa de entrada.
        </p>
      )}
    </section>
  );
}
