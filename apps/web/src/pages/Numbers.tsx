import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { IconPlus } from '../components/icons';
import {
  Alert,
  Button,
  Card,
  ChoiceCards,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorAlert,
  Field,
  Input,
  Loading,
  Modal,
  PageHeader,
  Select,
  StatusBadge,
} from '../components/ui';
import { api, fieldErrors } from '../lib/api';
import { formatBRL, formatDate, formatPhone } from '../lib/format';
import { inventoryStatus } from '../lib/labels';
import type {
  AvailableNumber,
  InventoryNumber,
  InventoryStatus,
  NumberProvider,
} from '../lib/types';

const STATUS_FILTERS: { value: '' | InventoryStatus; text: string }[] = [
  { value: '', text: 'Todos' },
  { value: 'available', text: 'Disponíveis' },
  { value: 'verifying', text: 'Em verificação' },
  { value: 'active', text: 'Em uso' },
  { value: 'quarantine', text: 'Quarentena' },
  { value: 'cancelled', text: 'Cancelados' },
];

function useProviders() {
  return useQuery({
    queryKey: ['providers'],
    queryFn: () => api.get<{ data: NumberProvider[] }>('/number-providers').then((r) => r.data),
  });
}

function ProviderForm({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [apiKind, setApiKind] = useState<'manual' | 'twilio'>('twilio');
  const create = useMutation({
    mutationFn: () =>
      api.post<NumberProvider>('/number-providers', {
        name: name.trim() || (apiKind === 'twilio' ? 'Twilio' : ''),
        apiKind,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['providers'] });
      onDone();
    },
  });
  const errs = fieldErrors(create.error);
  return (
    <form
      className="space-y-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <ChoiceCards
        name="p-kind"
        value={apiKind}
        onChange={setApiKind}
        options={[
          {
            value: 'twilio',
            title: 'Twilio',
            description:
              'Compra e cancela números pelo painel. O código da Meta chega por ligação e o painel confirma sozinho.',
          },
          {
            value: 'manual',
            title: 'Outro fornecedor',
            description: 'Chips ou números comprados por fora. Você digita o código que chegar.',
          },
        ]}
      />
      <Field
        label="Nome do fornecedor"
        htmlFor="p-name"
        error={errs.name}
        optional={apiKind === 'twilio'}
        hint={apiKind === 'twilio' ? 'Padrão: Twilio' : 'Ex.: Operadora X'}
      >
        <Input
          id="p-name"
          required={apiKind !== 'twilio'}
          minLength={2}
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      {create.error && !errs.name && <ErrorAlert error={create.error} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={create.isPending}>
          Cadastrar fornecedor
        </Button>
      </div>
    </form>
  );
}

function NumberForm({ providers, onDone }: { providers: NumberProvider[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [providerId, setProviderId] = useState(
    providers.length === 1 ? (providers[0]?.id ?? '') : '',
  );
  const [phone, setPhone] = useState('');
  const [cost, setCost] = useState('');
  const [notes, setNotes] = useState('');
  const create = useMutation({
    mutationFn: () =>
      api.post<InventoryNumber>('/number-inventory', {
        providerId,
        phone: phone.trim(),
        monthlyCostBrl: Number(cost.replace(',', '.') || '0'),
        notes: notes.trim() || null,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventory'] });
      onDone();
    },
  });
  const errs = fieldErrors(create.error);
  return (
    <form
      className="space-y-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        create.mutate();
      }}
    >
      <Field label="Fornecedor" htmlFor="i-prov" error={errs.providerId}>
        <Select
          id="i-prov"
          required
          value={providerId}
          onChange={(e) => setProviderId(e.target.value)}
        >
          <option value="">Escolha…</option>
          {providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label="Número"
        htmlFor="i-phone"
        error={errs.phone}
        hint="Com DDD. Ex.: (11) 98765-4321"
      >
        <Input
          id="i-phone"
          type="tel"
          required
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </Field>
      <Field label="Custo mensal (R$)" htmlFor="i-cost" error={errs.monthlyCostBrl}>
        <Input
          id="i-cost"
          inputMode="decimal"
          placeholder="0,00"
          value={cost}
          onChange={(e) => setCost(e.target.value)}
        />
      </Field>
      <Field label="Observações" htmlFor="i-notes" optional error={errs.notes}>
        <Input
          id="i-notes"
          maxLength={500}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </Field>
      {create.error && Object.keys(errs).length === 0 && <ErrorAlert error={create.error} />}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onDone}>
          Cancelar
        </Button>
        <Button type="submit" loading={create.isPending}>
          Adicionar ao estoque
        </Button>
      </div>
    </form>
  );
}

const parseCost = (v: string) => Number(v.replace(',', '.') || '0');

/** Busca números fixos na Twilio por DDD e compra o escolhido (gasta saldo da Twilio). */
function BuyForm({ providers, onDone }: { providers: NumberProvider[]; onDone: () => void }) {
  const qc = useQueryClient();
  const [providerId, setProviderId] = useState(providers[0]?.id ?? '');
  const [areaCode, setAreaCode] = useState('');
  const [cost, setCost] = useState('22,00');
  const [chosen, setChosen] = useState<AvailableNumber>();
  const search = useMutation({
    mutationFn: () =>
      api
        .get<{ data: AvailableNumber[] }>(`/number-providers/${providerId}/available`, {
          areaCode: areaCode || undefined,
        })
        .then((r) => r.data),
  });
  const buy = useMutation({
    mutationFn: (n: AvailableNumber) =>
      api.post<InventoryNumber>(`/number-providers/${providerId}/purchase`, {
        phone: n.phoneNumber,
        monthlyCostBrl: parseCost(cost),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventory'] });
      setChosen(undefined);
      onDone();
    },
  });
  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          search.mutate();
        }}
      >
        {providers.length > 1 && (
          <Field label="Conta" htmlFor="b-prov">
            <Select id="b-prov" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="DDD" htmlFor="b-ddd" optional>
          <Input
            id="b-ddd"
            inputMode="numeric"
            className="w-24"
            placeholder="11"
            maxLength={2}
            value={areaCode}
            onChange={(e) => setAreaCode(e.target.value.replace(/\D/g, '').slice(0, 2))}
          />
        </Field>
        <Field label="Custo mensal (R$)" htmlFor="b-cost">
          <Input
            id="b-cost"
            inputMode="decimal"
            className="w-32"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </Field>
        <Button type="submit" loading={search.isPending} disabled={areaCode.length === 1}>
          Buscar números
        </Button>
      </form>
      {search.error && <ErrorAlert error={search.error} />}
      {search.data &&
        (search.data.length === 0 ? (
          <EmptyState
            title="Nenhum número à venda"
            description="Tente outro DDD ou deixe o DDD em branco."
          />
        ) : (
          <ul className="max-h-80 divide-y divide-line overflow-y-auto rounded-xl border border-line">
            {search.data.map((n) => (
              <li
                key={n.phoneNumber}
                className="flex items-center justify-between gap-3 px-4 py-2.5"
              >
                <div>
                  <div className="font-medium text-fg">{formatPhone(n.phoneNumber)}</div>
                  {n.locality && <div className="text-xs text-muted">{n.locality}</div>}
                </div>
                <Button size="sm" variant="secondary" onClick={() => setChosen(n)}>
                  Comprar
                </Button>
              </li>
            ))}
          </ul>
        ))}
      <ConfirmDialog
        open={!!chosen}
        title="Comprar este número?"
        message={
          <>
            O número <strong>{formatPhone(chosen?.phoneNumber)}</strong> será comprado na Twilio e
            cobrado do saldo de lá todo mês até ser cancelado aqui no estoque.
          </>
        }
        confirmText="Comprar"
        loading={buy.isPending}
        error={buy.error}
        onConfirm={() => chosen && buy.mutate(chosen)}
        onClose={() => {
          buy.reset();
          setChosen(undefined);
        }}
      />
    </div>
  );
}

/** Cancela um número livre; se for da Twilio, a linha é cancelada lá (sem volta). */
function CancelDialog({
  number,
  twilio,
  onClose,
}: {
  number?: InventoryNumber;
  twilio: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const cancel = useMutation({
    mutationFn: () =>
      api.post<InventoryNumber>(`/number-inventory/${number?.id}/cancel`, {
        reason: reason.trim(),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventory'] });
      setReason('');
      onClose();
    },
  });
  return (
    <ConfirmDialog
      open={!!number}
      danger
      title="Cancelar este número?"
      message={
        <div className="space-y-3">
          <p>
            {formatPhone(number?.phoneE164)} sai do estoque.
            {twilio &&
              ' A linha também é cancelada na Twilio e pode ser vendida para outra pessoa: não dá para desfazer.'}
          </p>
          <Field label="Motivo" htmlFor="c-reason">
            <Input
              id="c-reason"
              minLength={3}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </div>
      }
      confirmText="Cancelar número"
      loading={cancel.isPending}
      error={cancel.error}
      onConfirm={() => reason.trim().length >= 3 && cancel.mutate()}
      onClose={() => {
        cancel.reset();
        onClose();
      }}
    />
  );
}

export function NumbersPage() {
  const [status, setStatus] = useState<'' | InventoryStatus>('');
  const [modal, setModal] = useState<'number' | 'provider' | 'buy'>();
  const [cancelling, setCancelling] = useState<InventoryNumber>();
  const providers = useProviders();
  const twilioProviders = (providers.data ?? []).filter((p) => p.apiKind === 'twilio');
  const isTwilio = (n?: InventoryNumber) =>
    !!n && twilioProviders.some((p) => p.id === n.providerId);
  const inventory = useQuery({
    queryKey: ['inventory', status],
    queryFn: () =>
      api
        .get<{ data: InventoryNumber[] }>('/number-inventory', { status: status || undefined })
        .then((r) => r.data),
  });
  const providerName = (id: string) => providers.data?.find((p) => p.id === id)?.name ?? '—';

  return (
    <>
      <PageHeader
        title="Números"
        description="Estoque de números próprios para clientes que não têm número de WhatsApp. Um número por cliente."
        actions={
          <>
            <Button variant="secondary" onClick={() => setModal('provider')}>
              Novo fornecedor
            </Button>
            <Button
              variant={twilioProviders.length ? 'secondary' : 'primary'}
              onClick={() => setModal('number')}
              disabled={!providers.data?.length}
            >
              <IconPlus className="size-4" /> Adicionar número
            </Button>
            {twilioProviders.length > 0 && (
              <Button onClick={() => setModal('buy')}>Comprar na Twilio</Button>
            )}
          </>
        }
      />
      <div className="space-y-6">
        {providers.data?.length === 0 && (
          <Alert tone="info" title="Cadastre um fornecedor primeiro">
            Todo número do estoque vem de um fornecedor (operadora ou serviço de números virtuais).
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="inv-status" className="text-sm text-muted">
            Mostrar
          </label>
          <Select
            id="inv-status"
            className="w-48"
            value={status}
            onChange={(e) => setStatus(e.target.value as '' | InventoryStatus)}
          >
            {STATUS_FILTERS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.text}
              </option>
            ))}
          </Select>
        </div>
        {inventory.isPending ? (
          <Loading />
        ) : inventory.error ? (
          <ErrorAlert error={inventory.error} retry={() => inventory.refetch()} />
        ) : inventory.data.length === 0 ? (
          <EmptyState
            title={status ? 'Nenhum número nesta situação' : 'Estoque vazio'}
            description="Adicione os números que vocês compraram para atribuir aos clientes."
          />
        ) : (
          <DataTable
            rows={inventory.data}
            rowKey={(n) => n.id}
            columns={[
              { key: 'phone', header: 'Número', render: (n) => formatPhone(n.phoneE164) },
              {
                key: 'status',
                header: 'Situação',
                render: (n) => <StatusBadge label={inventoryStatus(n.status)} />,
              },
              { key: 'prov', header: 'Fornecedor', render: (n) => providerName(n.providerId) },
              { key: 'cost', header: 'Custo/mês', render: (n) => formatBRL(n.monthlyCostBrl) },
              {
                key: 'since',
                header: 'Desde',
                render: (n) =>
                  n.status === 'quarantine' && n.quarantineUntil
                    ? `livre em ${formatDate(n.quarantineUntil)}`
                    : formatDate(n.acquiredAt),
              },
              {
                key: 'notes',
                header: 'Observações',
                render: (n) => n.notes ?? '—',
                hideOnCard: true,
              },
              {
                key: 'actions',
                header: '',
                render: (n) =>
                  n.status === 'available' || n.status === 'quarantine' ? (
                    <Button size="sm" variant="ghost" onClick={() => setCancelling(n)}>
                      Cancelar
                    </Button>
                  ) : null,
              },
            ]}
          />
        )}
        {(providers.data?.length ?? 0) > 0 && (
          <Card title="Fornecedores">
            <ul className="flex flex-wrap gap-2">
              {providers.data?.map((p) => (
                <li
                  key={p.id}
                  className="rounded-lg border border-line px-3 py-1.5 text-sm text-fg"
                >
                  {p.name}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <Modal
        open={modal === 'provider'}
        onClose={() => setModal(undefined)}
        title="Novo fornecedor"
      >
        <ProviderForm onDone={() => setModal(undefined)} />
      </Modal>
      <Modal
        open={modal === 'buy'}
        onClose={() => setModal(undefined)}
        title="Comprar número na Twilio"
      >
        <BuyForm providers={twilioProviders} onDone={() => setModal(undefined)} />
      </Modal>
      <CancelDialog
        number={cancelling}
        twilio={isTwilio(cancelling)}
        onClose={() => setCancelling(undefined)}
      />
      <Modal
        open={modal === 'number'}
        onClose={() => setModal(undefined)}
        title="Adicionar número ao estoque"
      >
        {providers.data && (
          <NumberForm providers={providers.data} onDone={() => setModal(undefined)} />
        )}
      </Modal>
    </>
  );
}
