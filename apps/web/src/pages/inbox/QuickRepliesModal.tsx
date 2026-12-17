import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Alert, Button, Field, Input, Modal, Textarea } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { inboxKeys, useQuickReplies } from '../../lib/queries';
import type { QuickReply } from '../../lib/types';

/** Respostas rápidas da empresa: o atendente digita "/atalho" no campo de mensagem. */
export function QuickRepliesModal({
  tenantId,
  open,
  onClose,
}: {
  tenantId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { can } = useAuth();
  const manage = can('inbox.manage');
  const list = useQuickReplies(tenantId);
  const qc = useQueryClient();
  const id = useId();
  const [editing, setEditing] = useState<QuickReply | null>(null);
  const [shortcut, setShortcut] = useState('');
  const [body, setBody] = useState('');
  const reset = () => {
    setEditing(null);
    setShortcut('');
    setBody('');
  };
  const path = `/tenants/${encodeURIComponent(tenantId)}/inbox/quick-replies`;
  const save = useMutation({
    mutationFn: () =>
      editing
        ? api.put(`${path}/${editing.id}`, { shortcut, body })
        : api.post(path, { shortcut, body }),
    onSuccess: () => {
      reset();
      void qc.invalidateQueries({ queryKey: inboxKeys.quickReplies(tenantId) });
    },
  });
  const remove = useMutation({
    mutationFn: (r: QuickReply) => api.del(`${path}/${r.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: inboxKeys.quickReplies(tenantId) }),
  });
  const valid = /^[a-z0-9-]{1,30}$/.test(shortcut) && body.trim().length > 0;

  return (
    <Modal open={open} onClose={onClose} title="Respostas rápidas" wide>
      <div className="space-y-5">
        <p className="text-sm text-muted">
          No campo de mensagem, digite <strong className="text-fg">/</strong> e o atalho para usar o
          texto pronto.
        </p>
        {manage && (
          <form
            className="space-y-3 rounded-xl border border-line p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) save.mutate();
            }}
          >
            <Field
              label="Atalho"
              htmlFor={`${id}-s`}
              hint="Letras minúsculas, números e hífen. Ex.: pix, prazo-entrega"
            >
              <Input
                id={`${id}-s`}
                value={shortcut}
                maxLength={30}
                onChange={(e) =>
                  setShortcut(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))
                }
              />
            </Field>
            <Field label="Texto" htmlFor={`${id}-b`}>
              <Textarea
                id={`${id}-b`}
                rows={3}
                value={body}
                maxLength={4096}
                onChange={(e) => setBody(e.target.value)}
              />
            </Field>
            {save.error && <Alert tone="danger">{errorMessage(save.error)}</Alert>}
            <div className="flex justify-end gap-2">
              {editing && (
                <Button type="button" variant="ghost" onClick={reset}>
                  Cancelar
                </Button>
              )}
              <Button type="submit" disabled={!valid} loading={save.isPending}>
                {editing ? 'Salvar resposta' : 'Criar resposta'}
              </Button>
            </div>
          </form>
        )}
        {list.data?.length ? (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {list.data.map((r) => (
              <li key={r.id} className="flex items-start gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-fg">/{r.shortcut}</p>
                  <p className="text-sm whitespace-pre-wrap break-words text-muted">{r.body}</p>
                </div>
                {manage && (
                  <div className="flex shrink-0 gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditing(r);
                        setShortcut(r.shortcut);
                        setBody(r.body);
                      }}
                    >
                      Editar
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => remove.mutate(r)}>
                      Excluir
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">
            {list.isPending ? 'Carregando…' : 'Nenhuma resposta rápida ainda.'}
          </p>
        )}
      </div>
    </Modal>
  );
}
