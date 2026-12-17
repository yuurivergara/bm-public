import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { IconPlus } from '../../components/icons';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  DataTable,
  EmptyState,
  ErrorAlert,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  Textarea,
} from '../../components/ui';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import { formatMillis, formatNumber, parseReais } from '../../lib/format';
import type { Plan, PlanLimitKey } from '../../lib/types';

export const PLANS_KEY = ['platform-plans'] as const;

const LIMITS: { key: PlanLimitKey; label: string }[] = [
  { key: 'numbers', label: 'Números' },
  { key: 'users', label: 'Usuários' },
  { key: 'contacts', label: 'Contatos' },
  { key: 'lists', label: 'Listas' },
  { key: 'templates', label: 'Modelos' },
  { key: 'automations', label: 'Automações' },
  { key: 'concurrentCampaigns', label: 'Disparos ao mesmo tempo' },
];

interface Form {
  code: string;
  name: string;
  description: string;
  price: string;
  messagePrice: string;
  numberPrice: string;
  aiCreditsMonthly: string;
  limits: Partial<Record<PlanLimitKey, string>>;
  public: boolean;
  active: boolean;
  sortOrder: string;
}

const reais = (millis: number) =>
  (millis / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

const fromPlan = (p?: Plan): Form => ({
  code: p?.code ?? '',
  name: p?.name ?? '',
  description: p?.description ?? '',
  price: p ? reais(p.priceMillis) : '',
  messagePrice: p ? reais(p.messagePriceMillis) : '',
  numberPrice: p ? reais(p.numberPriceMillis ?? 0) : '0,00',
  aiCreditsMonthly: String(p?.aiCreditsMonthly ?? 0),
  limits: Object.fromEntries(Object.entries(p?.limits ?? {}).map(([k, v]) => [k, String(v)])),
  public: p?.public ?? true,
  active: p?.active ?? true,
  sortOrder: String(p?.sortOrder ?? 0),
});

function toBody(f: Form): { body?: Record<string, unknown>; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const price = parseReais(f.price);
  const messagePrice = parseReais(f.messagePrice);
  const numberPrice = parseReais(f.numberPrice || '0');
  if (numberPrice === null || numberPrice < 0)
    errors.numberPriceMillis = 'Valor em reais, ex.: 39,90';
  if (price === null || price < 0) errors.priceMillis = 'Valor em reais, ex.: 197,00';
  if (messagePrice === null || messagePrice < 0)
    errors.messagePriceMillis = 'Valor em reais, ex.: 0,085';
  const limits: Record<string, number> = {};
  for (const l of LIMITS) {
    const v = f.limits[l.key]?.trim();
    if (!v) continue;
    if (!/^\d+$/.test(v)) errors[`limits.${l.key}`] = 'Número inteiro';
    else limits[l.key] = Number(v);
  }
  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    body: {
      code: f.code.trim(),
      name: f.name.trim(),
      description: f.description.trim() || null,
      priceMillis: price,
      messagePriceMillis: messagePrice,
      numberPriceMillis: numberPrice,
      aiCreditsMonthly: Number(f.aiCreditsMonthly || 0),
      limits,
      public: f.public,
      active: f.active,
      sortOrder: Number(f.sortOrder || 0),
    },
  };
}

function PlanModal({ plan, onClose }: { plan?: Plan; onClose: () => void }) {
  const qc = useQueryClient();
  const [form, setForm] = useState<Form>(() => fromPlan(plan));
  const [local, setLocal] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      plan
        ? api.patch<Plan>(`/platform/plans/${plan.id}`, body)
        : api.post<Plan>('/platform/plans', body),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: PLANS_KEY });
      onClose();
    },
  });
  const errs = { ...fieldErrors(save.error), ...local };
  // O erro de um campo some assim que ele é editado.
  const ERR_KEY: Partial<Record<keyof Form, string>> = {
    price: 'priceMillis',
    messagePrice: 'messagePriceMillis',
    numberPrice: 'numberPriceMillis',
  };
  const clear = (errKey: string) =>
    setLocal((l) => {
      const { [errKey]: _, ...rest } = l;
      return rest;
    });
  const set = (k: keyof Form) => (e: { target: { value: string } }) => {
    clear(ERR_KEY[k] ?? k);
    setForm((f) => ({ ...f, [k]: e.target.value }));
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    const { body, errors } = toBody(form);
    setLocal(errors);
    if (body) save.mutate(body);
  }

  return (
    <Modal open wide onClose={onClose} title={plan ? `Editar plano ${plan.name}` : 'Novo plano'}>
      <form onSubmit={submit} className="space-y-5" noValidate>
        {save.error && !Object.keys(fieldErrors(save.error)).length ? (
          <Alert tone="danger">{errorMessage(save.error)}</Alert>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nome" htmlFor="plan-name" error={errs.name}>
            <Input id="plan-name" required value={form.name} onChange={set('name')} />
          </Field>
          <Field
            label="Código"
            htmlFor="plan-code"
            error={errs.code}
            hint="Minúsculas e hífen; vai no link do site."
          >
            <Input id="plan-code" required value={form.code} onChange={set('code')} />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Descrição" htmlFor="plan-desc" error={errs.description} optional>
              <Textarea
                id="plan-desc"
                rows={2}
                value={form.description}
                onChange={set('description')}
              />
            </Field>
          </div>
          <Field label="Mensalidade (R$)" htmlFor="plan-price" error={errs.priceMillis}>
            <Input
              id="plan-price"
              inputMode="decimal"
              required
              value={form.price}
              onChange={set('price')}
            />
          </Field>
          <Field
            label="Preço por mensagem (R$)"
            htmlFor="plan-msg"
            error={errs.messagePriceMillis}
            hint="Até 3 casas: 0,085"
          >
            <Input
              id="plan-msg"
              inputMode="decimal"
              required
              value={form.messagePrice}
              onChange={set('messagePrice')}
            />
          </Field>
          <Field
            label="Mensalidade por número (R$)"
            htmlFor="plan-number"
            error={errs.numberPriceMillis}
            hint="Cobrada de quem compra número com a gente. 0 = sem cobrança."
          >
            <Input
              id="plan-number"
              inputMode="decimal"
              value={form.numberPrice}
              onChange={set('numberPrice')}
            />
          </Field>
          <Field label="Créditos de IA por mês" htmlFor="plan-ai" error={errs.aiCreditsMonthly}>
            <Input
              id="plan-ai"
              inputMode="numeric"
              value={form.aiCreditsMonthly}
              onChange={set('aiCreditsMonthly')}
            />
          </Field>
          <Field label="Ordem no site" htmlFor="plan-order" error={errs.sortOrder}>
            <Input
              id="plan-order"
              inputMode="numeric"
              value={form.sortOrder}
              onChange={set('sortOrder')}
            />
          </Field>
        </div>
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-fg">Limites (em branco = sem limite)</legend>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {LIMITS.map((l) => (
              <Field
                key={l.key}
                label={l.label}
                htmlFor={`limit-${l.key}`}
                error={errs[`limits.${l.key}`]}
              >
                <Input
                  id={`limit-${l.key}`}
                  inputMode="numeric"
                  value={form.limits[l.key] ?? ''}
                  onChange={(e) => {
                    clear(`limits.${l.key}`);
                    setForm((f) => ({ ...f, limits: { ...f.limits, [l.key]: e.target.value } }));
                  }}
                />
              </Field>
            ))}
          </div>
        </fieldset>
        <div className="space-y-3">
          <Checkbox
            checked={form.public}
            onChange={(v) => setForm((f) => ({ ...f, public: v }))}
            label="Aparece no site"
          />
          <Checkbox
            checked={form.active}
            onChange={(v) => setForm((f) => ({ ...f, active: v }))}
            label="Ativo"
            description="Plano inativo some do site, mas quem já assina continua nele."
          />
        </div>
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={save.isPending}>
            {plan ? 'Salvar plano' : 'Criar plano'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function PlansPage() {
  const plans = useQuery({
    queryKey: PLANS_KEY,
    queryFn: () => api.get<{ data: Plan[] }>('/platform/plans').then((r) => r.data),
  });
  const [editing, setEditing] = useState<Plan | 'new'>();

  return (
    <>
      <PageHeader
        title="Planos"
        description="Os planos públicos e ativos aparecem no site, com o preço."
        actions={
          <Button onClick={() => setEditing('new')}>
            <IconPlus className="size-4" /> Novo plano
          </Button>
        }
      />
      {plans.isPending ? (
        <Loading />
      ) : plans.error ? (
        <ErrorAlert error={plans.error} retry={() => plans.refetch()} />
      ) : plans.data.length === 0 ? (
        <EmptyState
          title="Nenhum plano cadastrado"
          description="Sem plano, o site mostra o convite para falar com a gente."
          action={<Button onClick={() => setEditing('new')}>Criar o primeiro plano</Button>}
        />
      ) : (
        <DataTable
          rows={plans.data}
          rowKey={(p) => p.id}
          onRowClick={(p) => setEditing(p)}
          rowLabel={(p) => `Editar ${p.name}`}
          columns={[
            {
              key: 'name',
              header: 'Plano',
              render: (p) => (
                <span className="font-medium text-fg">
                  {p.name} <span className="text-muted">({p.code})</span>
                </span>
              ),
            },
            { key: 'price', header: 'Mensalidade', render: (p) => formatMillis(p.priceMillis) },
            {
              key: 'msg',
              header: 'Por mensagem',
              render: (p) => formatMillis(p.messagePriceMillis, true),
            },
            { key: 'ai', header: 'IA/mês', render: (p) => formatNumber(p.aiCreditsMonthly) },
            {
              key: 'state',
              header: 'Situação',
              render: (p) =>
                !p.active ? (
                  <Badge>Inativo</Badge>
                ) : p.public ? (
                  <Badge tone="ok">No site</Badge>
                ) : (
                  <Badge tone="info">Só por convite</Badge>
                ),
            },
          ]}
        />
      )}
      {editing && (
        <PlanModal
          plan={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
        />
      )}
    </>
  );
}
