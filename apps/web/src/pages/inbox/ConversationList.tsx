import { NavLink } from 'react-router-dom';
import { IconSearch } from '../../components/icons';
import { Button, cx, EmptyState, ErrorAlert, Loading, Select } from '../../components/ui';
import { contactName, listTime, windowState } from '../../lib/inbox';
import { useConversations } from '../../lib/queries';
import type { Conversation, ConversationFilter } from '../../lib/types';

export const FILTERS: { id: ConversationFilter; label: string }[] = [
  { id: 'all', label: 'Todas' },
  { id: 'mine', label: 'Minhas' },
  { id: 'unassigned', label: 'Sem atendente' },
  { id: 'closed', label: 'Encerradas' },
];

function Item({ c, to }: { c: Conversation; to: string }) {
  const open = windowState(c.windowEndsAt).open;
  const name = contactName(c);
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cx(
          'flex gap-3 rounded-xl px-3 py-3 transition-colors',
          isActive ? 'bg-accent-soft' : 'hover:bg-subtle',
        )
      }
    >
      <span className="relative grid size-10 shrink-0 place-items-center rounded-full bg-subtle text-sm font-semibold text-fg">
        {name.replace(/^\+/, '').slice(0, 1).toUpperCase()}
        {open && c.status === 'open' && (
          <span
            title="Janela de 24 h aberta"
            className="absolute -right-0.5 -bottom-0.5 size-3 rounded-full border-2 border-canvas bg-ok"
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span
            className={cx(
              'truncate text-sm text-fg',
              c.unreadCount > 0 ? 'font-semibold' : 'font-medium',
            )}
          >
            {name}
          </span>
          <span className="shrink-0 text-[11px] text-muted">{listTime(c.lastMessageAt)}</span>
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <span className="truncate text-xs text-muted">{c.lastPreview ?? ''}</span>
          {c.unreadCount > 0 && (
            <span className="grid min-w-5 shrink-0 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-semibold text-on-accent">
              {c.unreadCount}
              <span className="sr-only"> não lidas</span>
            </span>
          )}
        </span>
        {c.assignee && (
          <span className="mt-0.5 block truncate text-[11px] text-muted">
            Com {c.assignee.name}
          </span>
        )}
      </span>
    </NavLink>
  );
}

export function ConversationList({
  tenantId,
  filter,
  setFilter,
  q,
  setQ,
  phoneNumberId,
  setPhoneNumberId,
  phones,
  hrefOf,
}: {
  tenantId: string;
  filter: ConversationFilter;
  setFilter: (f: ConversationFilter) => void;
  q: string;
  setQ: (q: string) => void;
  phoneNumberId: string;
  setPhoneNumberId: (id: string) => void;
  phones: { id: string; label: string }[];
  hrefOf: (id: string) => string;
}) {
  const list = useConversations(tenantId, { filter, q, phoneNumberId });
  const items = list.data?.pages.flatMap((p) => p.data) ?? [];
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b border-line p-3">
        <div role="tablist" aria-label="Filtro" className="flex gap-1 overflow-x-auto">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={cx(
                'shrink-0 rounded-full px-3 py-1.5 text-xs font-medium',
                filter === f.id ? 'bg-fg text-canvas' : 'text-muted hover:bg-subtle hover:text-fg',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Buscar conversa</span>
            <IconSearch className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Nome ou telefone"
              className="h-9 w-full rounded-lg border border-line bg-canvas pr-3 pl-9 text-sm text-fg placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </label>
          {phones.length > 1 && (
            <div className="w-36 shrink-0">
              <Select
                aria-label="Número"
                value={phoneNumberId}
                onChange={(e) => setPhoneNumberId(e.target.value)}
                className="h-9 text-xs"
              >
                <option value="">Todos</option>
                {phones.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {list.isPending && <Loading />}
        {list.error && <ErrorAlert error={list.error} retry={() => list.refetch()} />}
        {!list.isPending && !items.length && (
          <EmptyState
            title={
              q
                ? 'Nada encontrado'
                : filter === 'closed'
                  ? 'Nenhuma conversa encerrada'
                  : 'Nenhuma conversa ainda'
            }
            description={
              q
                ? 'Confira o nome ou o telefone.'
                : 'Quando alguém escrever para o seu número, a conversa aparece aqui na hora.'
            }
          />
        )}
        <ul className="space-y-0.5">
          {items.map((c) => (
            <li key={c.id}>
              <Item c={c} to={hrefOf(c.id)} />
            </li>
          ))}
        </ul>
        {list.hasNextPage && (
          <div className="p-2 text-center">
            <Button
              size="sm"
              variant="ghost"
              loading={list.isFetchingNextPage}
              onClick={() => list.fetchNextPage()}
            >
              Carregar mais
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
