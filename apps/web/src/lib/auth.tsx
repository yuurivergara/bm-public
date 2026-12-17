import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api, isUnauthenticated, onSessionExpired } from './api';
import type { Me, Membership, Permission } from './types';

/** Empresa ativa do cliente (quando ele tiver mais de uma). */
export const ACTIVE_TENANT_KEY = 'vendra.activeTenant';

function storedTenant(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_TENANT_KEY);
  } catch {
    return null;
  }
}

export const ME_KEY = ['me'] as const;

/** Marca que a última saída foi por expiração (a tela de login mostra o aviso). */
let expiredFlag = false;
export function consumeExpiredFlag(): boolean {
  const v = expiredFlag;
  expiredFlag = false;
  return v;
}

interface AuthValue {
  me: Me | null | undefined;
  loading: boolean;
  /** Equipe da plataforma ou cliente. */
  kind: Me['kind'] | undefined;
  /** Empresa ativa do cliente (undefined para a equipe da plataforma). */
  tenant: Membership | undefined;
  setActiveTenant: (tenantId: string) => void;
  /** Permissão: da plataforma (equipe) ou do papel na empresa ativa (cliente). */
  can: (p: Permission) => boolean;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

async function fetchMe(): Promise<Me | null> {
  try {
    return await api.get<Me>('/auth/me');
  } catch (err) {
    if (isUnauthenticated(err)) return null;
    throw err;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const meQuery = useQuery({ queryKey: ME_KEY, queryFn: fetchMe, staleTime: 5 * 60_000 });

  const reset = useCallback(() => {
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME_KEY[0] });
    qc.setQueryData(ME_KEY, null);
  }, [qc]);

  useEffect(
    () =>
      onSessionExpired(() => {
        if (qc.getQueryData(ME_KEY)) expiredFlag = true;
        reset();
      }),
    [qc, reset],
  );

  const [activeId, setActiveId] = useState<string | null>(storedTenant);
  const setActiveTenant = useCallback((tenantId: string) => {
    setActiveId(tenantId);
    try {
      window.localStorage.setItem(ACTIVE_TENANT_KEY, tenantId);
    } catch {
      // navegação privada: fica só na memória
    }
  }, []);

  const value = useMemo<AuthValue>(() => {
    const me = meQuery.data;
    const memberships = me?.memberships ?? [];
    const tenant =
      me?.kind === 'customer'
        ? (memberships.find((m) => m.tenantId === activeId) ?? memberships[0])
        : undefined;
    const perms = new Set(
      me?.kind === 'customer' ? (tenant?.permissions ?? []) : (me?.permissions ?? []),
    );
    return {
      me,
      loading: meQuery.isPending,
      kind: me?.kind,
      tenant,
      setActiveTenant,
      can: (p) => perms.has(p),
      logout: async () => {
        try {
          await api.post('/auth/logout');
        } finally {
          reset();
        }
      },
    };
  }, [meQuery.data, meQuery.isPending, reset, activeId, setActiveTenant]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth fora do AuthProvider');
  return v;
}
