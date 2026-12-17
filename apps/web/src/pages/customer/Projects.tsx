import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { IconFolder, IconPlus } from '../../components/icons';
import {
  Alert,
  Button,
  Checkbox,
  ConfirmDialog,
  cx,
  EmptyState,
  ErrorAlert,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
} from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { plural } from '../../lib/format';
import {
  customerKeys,
  keys,
  tenantPath,
  useCampaigns,
  useLists,
  useProjects,
  useTemplates,
} from '../../lib/queries';
import type { Project, ProjectItemKind } from '../../lib/types';

/** Cores dos projetos: a brasa da marca, o halo e tons de apoio que funcionam no fundo noite. */
export const PROJECT_COLORS = ['#ff7a2f', '#6d4dff', '#6fdcb4', '#ffc46b', '#9db4ff', '#ff6b7a'];

const KINDS: { kind: Exclude<ProjectItemKind, 'phone_number'>; label: string }[] = [
  { kind: 'list', label: 'Listas' },
  { kind: 'template', label: 'Modelos' },
  { kind: 'campaign', label: 'Disparos' },
];

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <fieldset className="flex flex-wrap gap-2">
      <legend className="sr-only">Cor</legend>
      {PROJECT_COLORS.map((c) => (
        <label key={c} className="cursor-pointer">
          <input
            type="radio"
            name="project-color"
            value={c}
            checked={value === c}
            onChange={() => onChange(c)}
            className="peer sr-only"
            aria-label={`Cor ${c}`}
          />
          <span
            className="block size-9 rounded-full border-2 border-transparent transition-transform peer-checked:scale-110 peer-checked:border-fg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
            style={{ background: c }}
          />
        </label>
      ))}
    </fieldset>
  );
}

function ProjectForm({
  initial,
  submitText,
  loading,
  onSubmit,
}: {
  initial?: { name: string; color: string };
  submitText: string;
  loading: boolean;
  onSubmit: (v: { name: string; color: string }) => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [color, setColor] = useState(initial?.color ?? PROJECT_COLORS[0] ?? '#ff7a2f');
  return (
    <form
      className="space-y-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (name.trim()) onSubmit({ name: name.trim(), color });
      }}
    >
      <Field
        label="Nome do projeto"
        htmlFor="project-name"
        hint="Ex.: Black Friday, Lançamento do curso."
      >
        <Input
          id="project-name"
          required
          maxLength={80}
          className="h-11"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className="space-y-2">
        <p className="text-sm font-medium text-fg">Cor</p>
        <ColorPicker value={color} onChange={setColor} />
      </div>
      <Button type="submit" loading={loading} className="w-full sm:w-auto">
        {submitText}
      </Button>
    </form>
  );
}

/** Escolher o que fica dentro do projeto (listas, modelos e disparos). */
function OrganizeModal({
  project,
  tenantId,
  onClose,
}: {
  project: Project;
  tenantId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const lists = useLists(tenantId);
  const templates = useTemplates(tenantId);
  const campaigns = useCampaigns(tenantId);
  const [kind, setKind] = useState<(typeof KINDS)[number]['kind']>('list');
  const source = kind === 'list' ? lists : kind === 'template' ? templates : campaigns;
  const items = (source.data ?? []) as {
    id: string;
    name: string;
    projectId?: string | null;
    language?: string;
  }[];
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const isChecked = (i: { id: string; projectId?: string | null }) =>
    checked[i.id] ?? i.projectId === project.id;

  const save = useMutation({
    mutationFn: async () => {
      const add = items.filter((i) => isChecked(i) && i.projectId !== project.id).map((i) => i.id);
      const remove = items
        .filter((i) => !isChecked(i) && i.projectId === project.id)
        .map((i) => i.id);
      if (add.length)
        await api.put(`${tenantPath(tenantId)}/projects/${project.id}/items`, { kind, ids: add });
      if (remove.length)
        await api.post(`${tenantPath(tenantId)}/projects/unassign`, { kind, ids: remove });
    },
    onSuccess: async () => {
      setChecked({});
      await Promise.all([
        qc.invalidateQueries({ queryKey: customerKeys.projects(tenantId) }),
        qc.invalidateQueries({ queryKey: keys.lists(tenantId) }),
        qc.invalidateQueries({ queryKey: keys.templates(tenantId) }),
        qc.invalidateQueries({ queryKey: keys.campaigns(tenantId) }),
      ]);
    },
  });

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Organizar: ${project.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Fechar
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Salvar {KINDS.find((k) => k.kind === kind)?.label.toLowerCase()}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex gap-1 rounded-xl bg-subtle p-1" role="tablist">
          {KINDS.map((k) => (
            <button
              key={k.kind}
              type="button"
              role="tab"
              aria-selected={kind === k.kind}
              onClick={() => {
                setKind(k.kind);
                setChecked({});
              }}
              className={cx(
                'flex-1 rounded-lg px-3 py-2 text-sm font-medium',
                kind === k.kind ? 'bg-surface text-fg shadow-xs' : 'text-muted hover:text-fg',
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
        {save.error ? <Alert tone="danger">{errorMessage(save.error)}</Alert> : null}
        {save.isSuccess && !Object.keys(checked).length ? (
          <Alert tone="ok">Projeto atualizado.</Alert>
        ) : null}
        {source.isPending ? (
          <Loading />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted">Nada para organizar aqui ainda.</p>
        ) : (
          <ul className="max-h-[50dvh] space-y-3 overflow-y-auto">
            {items.map((i) => (
              <li key={i.id}>
                <Checkbox
                  checked={isChecked(i)}
                  onChange={(v) => setChecked((c) => ({ ...c, [i.id]: v }))}
                  label={i.language ? `${i.name} (${i.language})` : i.name}
                  description={
                    i.projectId && i.projectId !== project.id ? 'Está em outro projeto' : undefined
                  }
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export function ProjectsPage() {
  const { tenant, can } = useAuth();
  const tenantId = tenant?.tenantId ?? '';
  const qc = useQueryClient();
  const projects = useProjects(tenantId);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Project>();
  const [organizing, setOrganizing] = useState<Project>();
  const [deleting, setDeleting] = useState<Project>();
  const writable = can('projects.write');
  const refresh = () => qc.invalidateQueries({ queryKey: customerKeys.projects(tenantId) });

  const create = useMutation({
    mutationFn: (v: { name: string; color: string }) =>
      api.post(`${tenantPath(tenantId)}/projects`, v),
    onSuccess: async () => {
      setCreating(false);
      await refresh();
    },
  });
  const update = useMutation({
    mutationFn: (v: { id: string; name: string; color: string }) =>
      api.patch(`${tenantPath(tenantId)}/projects/${v.id}`, { name: v.name, color: v.color }),
    onSuccess: async () => {
      setEditing(undefined);
      await refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`${tenantPath(tenantId)}/projects/${id}`),
    onSuccess: async () => {
      setDeleting(undefined);
      await refresh();
    },
  });

  return (
    <>
      <PageHeader
        title="Projetos"
        description="Pastas para separar listas, modelos e disparos por lançamento, produto ou cliente."
        actions={
          writable ? (
            <Button onClick={() => setCreating(true)}>
              <IconPlus className="size-4" /> Novo projeto
            </Button>
          ) : undefined
        }
      />
      {projects.isPending ? (
        <Loading />
      ) : projects.error ? (
        <ErrorAlert error={projects.error} retry={() => projects.refetch()} />
      ) : projects.data.length === 0 ? (
        <EmptyState
          icon={<IconFolder className="size-6" />}
          title="Nenhum projeto ainda"
          description="Crie um projeto para cada lançamento ou produto e organize o que pertence a ele."
          action={
            writable ? (
              <Button onClick={() => setCreating(true)}>
                <IconPlus className="size-4" /> Criar o primeiro projeto
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {projects.data.map((p) => (
            <li
              key={p.id}
              className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5"
              style={{ borderTopColor: p.color, borderTopWidth: 3 }}
            >
              <div className="flex items-center gap-3">
                <span
                  className="size-3 shrink-0 rounded-full"
                  style={{ background: p.color }}
                  aria-hidden="true"
                />
                <h2 className="min-w-0 flex-1 truncate text-lg font-semibold text-fg">{p.name}</h2>
              </div>
              <p className="text-sm text-muted">
                {plural(p.items.list, 'lista')}, {plural(p.items.template, 'modelo')},{' '}
                {plural(p.items.campaign, 'disparo')}
              </p>
              {writable && (
                <div className="mt-auto flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setOrganizing(p)}>
                    Organizar
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setEditing(p)}>
                    Editar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDeleting(p)}>
                    Excluir
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <Modal open={creating} onClose={() => setCreating(false)} title="Novo projeto">
        {create.error ? <Alert tone="danger">{errorMessage(create.error)}</Alert> : null}
        <ProjectForm
          submitText="Criar projeto"
          loading={create.isPending}
          onSubmit={(v) => create.mutate(v)}
        />
      </Modal>
      <Modal open={!!editing} onClose={() => setEditing(undefined)} title="Editar projeto">
        {update.error ? <Alert tone="danger">{errorMessage(update.error)}</Alert> : null}
        {editing && (
          <ProjectForm
            key={editing.id}
            initial={editing}
            submitText="Salvar"
            loading={update.isPending}
            onSubmit={(v) => update.mutate({ id: editing.id, ...v })}
          />
        )}
      </Modal>
      {organizing && (
        <OrganizeModal
          project={organizing}
          tenantId={tenantId}
          onClose={() => setOrganizing(undefined)}
        />
      )}
      <ConfirmDialog
        open={!!deleting}
        title="Excluir projeto?"
        message="As listas, modelos e disparos continuam existindo; só saem do projeto."
        confirmText="Excluir projeto"
        danger
        loading={remove.isPending}
        error={remove.error}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
        onClose={() => setDeleting(undefined)}
      />
    </>
  );
}
