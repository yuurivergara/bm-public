import { BrandMark, Wordmark } from '@bm/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useInboxStream, useUnreadAttention } from '../lib/inbox-stream';
import { APPROVAL_LABELS, MEMBER_ROLE_LABELS, ROLE_LABELS } from '../lib/labels';
import { useInboxSummary } from '../lib/queries';
import type { Permission } from '../lib/types';
import {
  IconBuilding,
  IconChat,
  IconClients,
  IconClose,
  IconCollapse,
  IconContacts,
  IconFolder,
  IconHome,
  IconLogout,
  IconMenu,
  IconPhone,
  IconSend,
  IconShield,
  IconTag,
  IconTemplate,
  IconUsers,
  IconWallet,
} from './icons';
import { Badge, cx } from './ui';

export interface NavItem {
  to: string;
  label: string;
  icon: ReactNode;
  permission?: Permission;
  /** Aparece na barra inferior do celular (no máximo 4). */
  primary?: boolean;
  /** Número no selo (ex.: conversas não lidas). */
  badge?: number;
}

const PLATFORM_NAV: NavItem[] = [
  {
    to: '/admin/clientes',
    label: 'Clientes',
    icon: <IconClients />,
    permission: 'tenants.read',
    primary: true,
  },
  {
    to: '/admin/disparos',
    label: 'Disparos',
    icon: <IconSend />,
    permission: 'campaigns.read',
    primary: true,
  },
  {
    to: '/admin/numeros',
    label: 'Números',
    icon: <IconPhone />,
    permission: 'numbers.manage',
    primary: true,
  },
  {
    to: '/admin/aprovacoes',
    label: 'Aprovações',
    icon: <IconShield />,
    permission: 'platform.approvals',
    primary: true,
  },
  { to: '/admin/planos', label: 'Planos', icon: <IconTag />, permission: 'platform.billing' },
  { to: '/admin/usuarios', label: 'Usuários', icon: <IconUsers />, permission: 'users.manage' },
];

/** Itens do cliente; as telas da área do cliente entram aqui (Task 12). */
export const CUSTOMER_NAV: NavItem[] = [
  { to: '/inicio', label: 'Início', icon: <IconHome />, primary: true },
  {
    to: '/conversas',
    label: 'Conversas',
    icon: <IconChat />,
    permission: 'inbox.read',
    primary: true,
  },
  {
    to: '/disparos',
    label: 'Disparos',
    icon: <IconSend />,
    permission: 'campaigns.read',
    primary: true,
  },
  {
    to: '/contatos',
    label: 'Contatos',
    icon: <IconContacts />,
    permission: 'contacts.read',
    primary: true,
  },
  {
    to: '/modelos',
    label: 'Modelos',
    icon: <IconTemplate />,
    permission: 'templates.read',
    primary: true,
  },
  { to: '/whatsapp', label: 'WhatsApp', icon: <IconPhone />, permission: 'assets.read' },
  { to: '/numero', label: 'Números', icon: <IconPhone />, permission: 'numbers.read' },
  { to: '/opt-out', label: 'Opt-out', icon: <IconShield />, permission: 'contacts.read' },
  { to: '/projetos', label: 'Projetos', icon: <IconFolder />, permission: 'tenants.read' },
  { to: '/empresa', label: 'Empresa', icon: <IconBuilding />, permission: 'tenants.read' },
  { to: '/cobranca', label: 'Cobrança', icon: <IconWallet />, permission: 'billing.read' },
];

const COLLAPSED_KEY = 'vendra.sidebarCollapsed';

function useNavItems(): NavItem[] {
  const { kind, can, tenant } = useAuth();
  const inbox = kind === 'customer' && can('inbox.read');
  const tenantId = tenant?.tenantId ?? '';
  // tempo real da caixa para o selo do menu (a tela de conversas usa o mesmo canal)
  useInboxStream(tenantId, inbox);
  const summary = useInboxSummary(tenantId, inbox);
  useUnreadAttention(inbox ? summary.data?.unread : undefined);
  const items = kind === 'customer' ? CUSTOMER_NAV : PLATFORM_NAV;
  return items
    .filter((n) => !n.permission || can(n.permission))
    .map((n) => (n.to === '/conversas' ? { ...n, badge: summary.data?.unread } : n));
}

function NavBadge({ n, compact }: { n?: number; compact?: boolean }) {
  if (!n) return null;
  return (
    <span
      className={cx(
        'grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] leading-5 font-semibold text-on-accent',
        compact ? 'absolute -top-1 -right-2' : 'ml-auto',
      )}
    >
      {n > 99 ? '99+' : n}
      <span className="sr-only"> não lidas</span>
    </span>
  );
}

function NavList({
  items,
  collapsed,
  onNavigate,
}: {
  items: NavItem[];
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <ul className="space-y-1">
      {items.map((n) => (
        <li key={n.to}>
          <NavLink
            to={n.to}
            onClick={onNavigate}
            title={collapsed ? n.label : undefined}
            className={({ isActive }) =>
              cx(
                'flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors',
                collapsed && 'justify-center px-0',
                isActive
                  ? 'bg-accent-soft text-accent'
                  : 'text-muted hover:bg-subtle hover:text-fg',
              )
            }
          >
            <span className="relative">
              {n.icon}
              {collapsed && <NavBadge n={n.badge} compact />}
            </span>
            <span className={cx(collapsed && 'sr-only')}>{n.label}</span>
            {!collapsed && <NavBadge n={n.badge} />}
          </NavLink>
        </li>
      ))}
    </ul>
  );
}

/** Empresa ativa do cliente, com o status da análise. */
function TenantBox({ collapsed }: { collapsed?: boolean }) {
  const { tenant, me, setActiveTenant } = useAuth();
  if (!tenant || collapsed) return null;
  const approval = APPROVAL_LABELS[tenant.approvalStatus];
  const many = (me?.memberships.length ?? 0) > 1;
  return (
    <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
      {many ? (
        <select
          aria-label="Empresa"
          className="w-full rounded-lg border border-line bg-canvas px-2 py-1.5 text-sm text-fg"
          value={tenant.tenantId}
          onChange={(e) => setActiveTenant(e.target.value)}
        >
          {me?.memberships.map((m) => (
            <option key={m.tenantId} value={m.tenantId}>
              {m.tenantName}
            </option>
          ))}
        </select>
      ) : (
        <p className="truncate text-sm font-semibold text-fg">{tenant.tenantName}</p>
      )}
      <Badge tone={approval.tone}>{approval.text}</Badge>
    </div>
  );
}

function UserBox({ collapsed }: { collapsed?: boolean }) {
  const { me, kind, tenant, logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!me) return null;
  const roleText =
    kind === 'customer' && tenant
      ? MEMBER_ROLE_LABELS[tenant.role]
      : (ROLE_LABELS[me.user.role]?.text ?? me.user.role);
  return (
    <div
      className={cx(
        'flex items-center gap-3 rounded-xl border border-line bg-surface p-3',
        collapsed && 'flex-col p-2',
      )}
    >
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full bg-subtle text-sm font-semibold text-fg"
        title={collapsed ? me.user.name : undefined}
      >
        {me.user.name.slice(0, 1).toUpperCase()}
      </span>
      {!collapsed && (
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-fg">{me.user.name}</p>
          <p className="truncate text-xs text-muted">{roleText}</p>
        </div>
      )}
      <button
        type="button"
        title="Sair"
        aria-label="Sair"
        disabled={busy}
        className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg"
        onClick={async () => {
          setBusy(true);
          try {
            await logout();
          } finally {
            navigate('/login', { replace: true });
          }
        }}
      >
        <IconLogout />
      </button>
    </div>
  );
}

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Casca do painel. Computador: barra lateral que recolhe para só os ícones. Celular e tablet:
 * barra superior, barra inferior com os itens principais e gaveta com o menu completo.
 */
export function Layout() {
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const location = useLocation();
  const items = useNavItems();
  const primary = items.filter((n) => n.primary).slice(0, 4);
  const home = items[0]?.to ?? '/';

  // fecha a gaveta ao trocar de página
  // biome-ignore lint/correctness/useExhaustiveDependencies: dispara só na mudança de rota
  useEffect(() => setDrawer(false), [location.pathname]);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const toggleCollapsed = () =>
    setCollapsed((v) => {
      try {
        window.localStorage.setItem(COLLAPSED_KEY, v ? '0' : '1');
      } catch {
        // sem localStorage: vale só nesta aba
      }
      return !v;
    });

  return (
    <div className="min-h-dvh lg:flex">
      {/* Barra lateral (computador) */}
      <aside
        className={cx(
          'sticky top-0 hidden h-dvh shrink-0 flex-col gap-6 border-r border-line bg-canvas p-3 transition-[width] duration-200 lg:flex',
          collapsed ? 'w-[76px]' : 'w-64',
        )}
      >
        <div
          className={cx(
            'flex items-center pt-2',
            collapsed ? 'justify-center' : 'justify-between px-2',
          )}
        >
          <Link to={home} aria-label="Vendra, início">
            {collapsed ? <BrandMark size={30} /> : <Wordmark size={28} />}
          </Link>
          {!collapsed && (
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label="Recolher menu"
              title="Recolher menu"
              className="flex size-9 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg"
            >
              <IconCollapse />
            </button>
          )}
        </div>
        <TenantBox collapsed={collapsed} />
        <nav aria-label="Principal" className="flex-1 overflow-y-auto">
          <NavList items={items} collapsed={collapsed} />
        </nav>
        {collapsed && (
          <button
            type="button"
            onClick={toggleCollapsed}
            aria-label="Expandir menu"
            title="Expandir menu"
            className="mx-auto flex size-10 rotate-180 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg"
          >
            <IconCollapse />
          </button>
        )}
        <UserBox collapsed={collapsed} />
      </aside>

      {/* Barra superior (celular e tablet) */}
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-line bg-canvas/90 px-4 backdrop-blur lg:hidden">
        <Link to={home} aria-label="Vendra, início">
          <Wordmark size={26} />
        </Link>
        <button
          type="button"
          className="flex size-11 items-center justify-center rounded-xl text-fg hover:bg-subtle"
          aria-label="Abrir menu"
          aria-expanded={drawer}
          aria-controls="menu-gaveta"
          onClick={() => setDrawer(true)}
        >
          <IconMenu />
        </button>
      </header>

      {/* Gaveta (celular e tablet) */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            aria-label="Fechar menu"
            className="absolute inset-0 bg-black/60"
            onClick={() => setDrawer(false)}
          />
          <div
            id="menu-gaveta"
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="absolute inset-y-0 right-0 flex w-[min(320px,88vw)] flex-col gap-5 border-l border-line bg-canvas p-4"
          >
            <div className="flex items-center justify-between">
              <Wordmark size={26} />
              <button
                type="button"
                aria-label="Fechar menu"
                className="flex size-11 items-center justify-center rounded-xl text-fg hover:bg-subtle"
                onClick={() => setDrawer(false)}
              >
                <IconClose />
              </button>
            </div>
            <TenantBox />
            <nav aria-label="Menu completo" className="flex-1 overflow-y-auto">
              <NavList items={items} onNavigate={() => setDrawer(false)} />
            </nav>
            <UserBox />
          </div>
        </div>
      )}

      <main className="min-w-0 flex-1 px-4 pt-6 pb-28 sm:px-6 lg:px-10 lg:py-8">
        <div className="mx-auto max-w-6xl">
          <Outlet />
        </div>
      </main>

      {/* Barra inferior (celular e tablet) */}
      {primary.length > 1 && (
        <nav
          aria-label="Atalhos"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
        >
          <ul className="mx-auto flex max-w-lg">
            {primary.map((n) => (
              <li key={n.to} className="flex-1">
                <NavLink
                  to={n.to}
                  className={({ isActive }) =>
                    cx(
                      'flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium',
                      isActive ? 'text-accent' : 'text-muted',
                    )
                  }
                >
                  <span className="relative">
                    {n.icon}
                    <NavBadge n={n.badge} compact />
                  </span>
                  {n.label}
                </NavLink>
              </li>
            ))}
            <li className="flex-1">
              <button
                type="button"
                onClick={() => setDrawer(true)}
                className="flex min-h-16 w-full flex-col items-center justify-center gap-1 text-xs font-medium text-muted"
              >
                <IconMenu />
                Mais
              </button>
            </li>
          </ul>
        </nav>
      )}
    </div>
  );
}
