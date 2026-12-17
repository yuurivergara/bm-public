import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useId, useMemo, useRef, useState } from 'react';
import { IconArrowUp, IconPaperclip } from '../../components/icons';
import { MessagePreview } from '../../components/MessagePreview';
import { Alert, Button, cx, Input, Select } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { expandShortcut, MESSAGE_MAX, matchShortcuts } from '../../lib/inbox';
import {
  connectedPhones,
  inboxKeys,
  useAssets,
  useQuickReplies,
  useTemplates,
} from '../../lib/queries';
import {
  extractVariables,
  renderTemplate,
  templateBody,
  templateButtons,
  templateFooter,
  templateNeeds,
} from '../../lib/templates';
import type { Conversation, InboxMessage } from '../../lib/types';

const path = (tenantId: string, id: string) =>
  `/tenants/${encodeURIComponent(tenantId)}/inbox/conversations/${id}`;

function useInvalidate(tenantId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: inboxKeys.all(tenantId) });
}

/** Janela fechada: só modelo aprovado (cobrado ao preço do plano). */
function TemplateReply({ tenantId, conv }: { tenantId: string; conv: Conversation }) {
  const templates = useTemplates(tenantId);
  const assets = useAssets(tenantId);
  const invalidate = useInvalidate(tenantId);
  const id = useId();
  const wabaId = connectedPhones(assets.data).find((p) => p.id === conv.phoneNumber.id)?.waba.id;
  const usable = (templates.data ?? []).filter((t) => {
    if (t.status !== 'APPROVED') return false;
    if (wabaId && t.wabaId !== wabaId) return false;
    const n = templateNeeds(t);
    return !n.unsupported && !n.headerMedia && !n.urlButtons.length && n.copyCode === null;
  });
  const [templateId, setTemplateId] = useState('');
  const tpl = usable.find((t) => t.id === templateId);
  const body = tpl ? templateBody(tpl) : '';
  const vars = useMemo(() => extractVariables(body), [body]);
  const [values, setValues] = useState<Record<string, string>>({});
  const varValue = (k: string, i: number) =>
    values[k] ?? (i === 0 && conv.profileName ? (conv.profileName.split(' ')[0] ?? '') : '');
  const send = useMutation({
    mutationFn: () =>
      api.post<InboxMessage>(`${path(tenantId, conv.id)}/messages`, {
        type: 'template',
        templateId,
        variables: Object.fromEntries(
          vars.map((k, i) => [k, { source: 'fixed', value: varValue(k, i) }]),
        ),
      }),
    onSuccess: () => {
      setTemplateId('');
      setValues({});
      void invalidate();
    },
  });
  const missing = vars.some((k, i) => !varValue(k, i).trim());
  return (
    <div className="space-y-3 border-t border-line bg-surface p-3 sm:p-4">
      <p className="text-sm text-muted">
        Passaram 24 h desde a última mensagem do contato. Para retomar, envie um modelo aprovado
        (cobrado como uma mensagem do seu plano).
      </p>
      {!conv.waPhone && (
        <Alert tone="warn">
          Este contato usa nome de usuário, sem telefone: só dá para responder quando ele escrever
          de novo.
        </Alert>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-3">
          <label htmlFor={`${id}-tpl`} className="block text-sm font-medium text-fg">
            Modelo
          </label>
          <Select
            id={`${id}-tpl`}
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value)}
            disabled={!conv.waPhone}
          >
            <option value="">
              {templates.isPending
                ? 'Carregando…'
                : usable.length
                  ? 'Escolha um modelo'
                  : 'Nenhum modelo aprovado'}
            </option>
            {usable.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
          {vars.map((k, i) => (
            <div key={k} className="space-y-1">
              <label htmlFor={`${id}-v-${k}`} className="block text-xs font-medium text-muted">
                Variável {`{{${k}}}`}
              </label>
              <Input
                id={`${id}-v-${k}`}
                value={varValue(k, i)}
                onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
              />
            </div>
          ))}
        </div>
        {tpl && (
          <MessagePreview
            body={renderTemplate(body, Object.fromEntries(vars.map((k, i) => [k, varValue(k, i)])))}
            footer={templateFooter(tpl)}
            buttons={templateButtons(tpl)}
          />
        )}
      </div>
      {send.error && <Alert tone="danger">{errorMessage(send.error)}</Alert>}
      <div className="flex justify-end">
        <Button
          disabled={!tpl || missing || send.isPending}
          loading={send.isPending}
          onClick={() => send.mutate()}
        >
          Enviar modelo
        </Button>
      </div>
    </div>
  );
}

/** Campo de resposta: texto (com "/atalho"), anexo e nota interna. */
export function Composer({
  tenantId,
  conv,
  windowOpen,
  replyTo,
  onClearReply,
}: {
  tenantId: string;
  conv: Conversation;
  windowOpen: boolean;
  replyTo?: InboxMessage;
  onClearReply: () => void;
}) {
  const [mode, setMode] = useState<'reply' | 'note'>('reply');
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const quick = useQuickReplies(tenantId);
  const invalidate = useInvalidate(tenantId);
  const suggestions = mode === 'reply' ? matchShortcuts(text, quick.data ?? []).slice(0, 6) : [];
  const id = useId();

  const send = useMutation({
    mutationFn: async () => {
      if (mode === 'note') {
        return api.post<InboxMessage>(`${path(tenantId, conv.id)}/notes`, { text: text.trim() });
      }
      if (file) {
        const form = new FormData();
        if (text.trim()) form.set('caption', text.trim());
        form.set('file', file);
        return api.upload<InboxMessage>(`${path(tenantId, conv.id)}/messages`, form);
      }
      return api.post<InboxMessage>(`${path(tenantId, conv.id)}/messages`, {
        type: 'text',
        text: expandShortcut(text, quick.data ?? []).trim(),
        replyTo: replyTo?.id,
      });
    },
    onSuccess: () => {
      setText('');
      setFile(null);
      onClearReply();
      void invalidate();
    },
  });

  if (mode === 'reply' && !windowOpen) {
    return (
      <div>
        <ModeTabs mode={mode} setMode={setMode} />
        <TemplateReply tenantId={tenantId} conv={conv} />
      </div>
    );
  }

  const canSend =
    (text.trim().length > 0 || !!file) && text.length <= MESSAGE_MAX && !send.isPending;
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (suggestions.length === 1 && suggestions[0]) setText(suggestions[0].body);
      else if (canSend) send.mutate();
    }
  };

  return (
    <div>
      <ModeTabs mode={mode} setMode={setMode} />
      <div
        className={cx(
          'relative space-y-2 border-t border-line p-3 sm:p-4',
          mode === 'note' ? 'bg-warn-soft/60' : 'bg-surface',
        )}
      >
        {suggestions.length > 0 && (
          <ul
            aria-label="Respostas rápidas"
            className="absolute inset-x-3 bottom-full mb-2 max-h-60 overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-xl sm:inset-x-4"
          >
            {suggestions.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  className="w-full rounded-lg px-3 py-2 text-left hover:bg-subtle"
                  onClick={() => setText(r.body)}
                >
                  <span className="block text-sm font-medium text-fg">/{r.shortcut}</span>
                  <span className="block truncate text-xs text-muted">{r.body}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {replyTo && mode === 'reply' && (
          <div className="flex items-start justify-between gap-2 rounded-lg border-l-2 border-accent bg-subtle px-3 py-1.5">
            <p className="line-clamp-2 text-xs text-muted">
              Respondendo: {replyTo.body ?? 'mídia'}
            </p>
            <button
              type="button"
              className="text-xs text-muted hover:text-fg"
              onClick={onClearReply}
            >
              Cancelar
            </button>
          </div>
        )}
        {file && (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-subtle px-3 py-1.5 text-xs">
            <span className="truncate text-fg">📎 {file.name}</span>
            <button
              type="button"
              className="text-muted hover:text-fg"
              onClick={() => setFile(null)}
            >
              Remover
            </button>
          </div>
        )}
        <label htmlFor={`${id}-text`} className="sr-only">
          {mode === 'note' ? 'Nota interna' : 'Mensagem'}
        </label>
        <div className="flex items-end gap-2">
          {mode === 'reply' && (
            <>
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                accept="image/jpeg,image/png,video/mp4,video/3gpp,audio/*,application/pdf,text/plain,.doc,.docx,.xls,.xlsx,.ppt,.pptx"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <button
                type="button"
                aria-label="Anexar arquivo"
                title="Anexar arquivo"
                className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg"
                onClick={() => fileRef.current?.click()}
              >
                <IconPaperclip />
              </button>
            </>
          )}
          <textarea
            id={`${id}-text`}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            placeholder={
              mode === 'note'
                ? 'Só a sua equipe vê esta nota'
                : file
                  ? 'Legenda (opcional)'
                  : 'Escreva a resposta — "/" usa uma resposta rápida'
            }
            className="max-h-40 min-h-10 w-full min-w-0 resize-none rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-fg placeholder:text-muted focus:border-accent focus:outline-none"
            style={{ fieldSizing: 'content' } as React.CSSProperties}
          />
          <Button
            aria-label={mode === 'note' ? 'Salvar nota' : 'Enviar'}
            title={mode === 'note' ? 'Salvar nota' : 'Enviar'}
            disabled={!canSend}
            loading={send.isPending}
            onClick={() => send.mutate()}
            className="size-10 shrink-0 px-0!"
          >
            <IconArrowUp />
          </Button>
        </div>
        <div className="flex justify-between text-[11px] text-muted">
          <span>
            {mode === 'note'
              ? 'Nota interna: não vai para o contato'
              : 'Enter envia · Shift+Enter quebra a linha'}
          </span>
          <span className={cx(text.length > MESSAGE_MAX && 'text-danger')}>
            {text.length}/{MESSAGE_MAX}
          </span>
        </div>
        {send.error && <Alert tone="danger">{errorMessage(send.error)}</Alert>}
      </div>
    </div>
  );
}

function ModeTabs({
  mode,
  setMode,
}: {
  mode: 'reply' | 'note';
  setMode: (m: 'reply' | 'note') => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Tipo de mensagem"
      className="flex gap-1 border-t border-line bg-canvas px-3 pt-2"
    >
      {(
        [
          ['reply', 'Responder'],
          ['note', 'Nota interna'],
        ] as const
      ).map(([m, label]) => (
        <button
          key={m}
          type="button"
          role="tab"
          aria-selected={mode === m}
          onClick={() => setMode(m)}
          className={cx(
            '-mb-px rounded-t-lg px-3 py-1.5 text-xs font-medium',
            mode === m ? 'bg-surface text-fg' : 'text-muted hover:text-fg',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
