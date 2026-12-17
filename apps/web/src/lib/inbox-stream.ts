import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { API_BASE } from './api';
import { inboxKeys } from './queries';

/**
 * Tempo real da caixa (SSE). Cada evento invalida as consultas da caixa da empresa; o
 * EventSource reconecta sozinho quando a conexão cai.
 */
export function useInboxStream(tenantId: string, enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!tenantId || !enabled || typeof EventSource === 'undefined') return;
    const es = new EventSource(`${API_BASE}/tenants/${encodeURIComponent(tenantId)}/inbox/stream`, {
      withCredentials: true,
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onEvent = () => {
      // junta rajadas (vários status de uma vez) numa só atualização
      if (timer) return;
      timer = setTimeout(() => {
        timer = undefined;
        void qc.invalidateQueries({ queryKey: inboxKeys.all(tenantId) });
      }, 250);
    };
    es.addEventListener('conversation', onEvent);
    return () => {
      if (timer) clearTimeout(timer);
      es.close();
    };
  }, [tenantId, enabled, qc]);
}

/**
 * Selo de não lidas fora da aba: título "(3) Vendra" e aviso do navegador quando chega
 * mensagem nova com a aba escondida (se a pessoa permitiu).
 */
export function useUnreadAttention(unread: number | undefined) {
  const last = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (unread === undefined) return;
    const base = document.title.replace(/^\(\d+\)\s*/, '');
    document.title = unread > 0 ? `(${unread}) ${base}` : base;
    const prev = last.current;
    last.current = unread;
    if (
      prev !== undefined &&
      unread > prev &&
      document.hidden &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      new Notification('Nova mensagem no Vendra', {
        body: unread === 1 ? '1 conversa sem resposta' : `${unread} conversas sem resposta`,
        tag: 'vendra-inbox',
      });
    }
  }, [unread]);
}
