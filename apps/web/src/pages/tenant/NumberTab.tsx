import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Alert,
  Button,
  Card,
  ChoiceCards,
  DefinitionList,
  ErrorAlert,
  Field,
  Input,
  Loading,
  Select,
  StatusBadge,
  Steps,
} from '../../components/ui';
import { api, fieldErrors } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { formatDateTime, formatMillis, formatPhone } from '../../lib/format';
import { phoneStatus, registrationStatus } from '../../lib/labels';
import { usePaths } from '../../lib/paths';
import { allWabas, keys, tenantPath, useAssets, useTenantNumber } from '../../lib/queries';
import type { InventoryNumber, TenantNumber } from '../../lib/types';

const STEP_INDEX: Record<string, number> = {
  added: 1,
  code_requested: 2,
  code_verified: 3,
  registered: 4,
  deregistered: 3,
};

function useNumberAction(tenantId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api.post<TenantNumber>(`${tenantPath(tenantId)}${path}`, body),
    onSuccess: (data) => {
      qc.setQueryData(keys.tenantNumber(tenantId), data);
      qc.invalidateQueries({ queryKey: keys.assets(tenantId) });
    },
  });
}

function AssignForm({ tenantId, retry }: { tenantId: string; retry?: boolean }) {
  const paths = usePaths();
  const assets = useAssets(tenantId);
  const inventory = useQuery({
    queryKey: ['inventory', 'available'],
    queryFn: () =>
      api
        .get<{ data: InventoryNumber[] }>('/number-inventory', { status: 'available' })
        .then((r) => r.data),
  });
  const wabas = allWabas(assets.data);
  const [wabaId, setWabaId] = useState('');
  const [inventoryId, setInventoryId] = useState('');
  const [verifiedName, setVerifiedName] = useState('');
  const action = useNumberAction(tenantId);
  const errs = fieldErrors(action.error);
  const chosenWaba = wabaId || (wabas.length === 1 ? (wabas[0]?.id ?? '') : '');

  if (assets.isPending) return <Loading />;
  if (wabas.length === 0) {
    return (
      <Alert tone="warn" title="Conecte o WhatsApp do cliente primeiro">
        O número é adicionado na conta do WhatsApp do cliente.{' '}
        <Link className="font-medium underline" to={paths.section(tenantId, 'whatsapp')}>
          Ir para Conexão WhatsApp
        </Link>
      </Alert>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    action.mutate({
      path: '/number/assign',
      body: {
        wabaId: chosenWaba,
        verifiedName: verifiedName.trim(),
        ...(inventoryId ? { inventoryId } : {}),
      },
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {wabas.length > 1 && (
        <Field label="Conta do WhatsApp" htmlFor="n-waba" error={errs.wabaId}>
          <Select
            id="n-waba"
            required
            value={chosenWaba}
            onChange={(e) => setWabaId(e.target.value)}
          >
            <option value="">Escolha…</option>
            {wabas.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name ?? w.metaWabaId}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {!retry && (
        <Field
          label="Número do estoque"
          htmlFor="n-inv"
          error={errs.inventoryId}
          hint={inventory.data?.length === 0 ? 'Não há números disponíveis no estoque.' : undefined}
        >
          <Select id="n-inv" value={inventoryId} onChange={(e) => setInventoryId(e.target.value)}>
            <option value="">O próximo disponível (automático)</option>
            {(inventory.data ?? []).map((n) => (
              <option key={n.id} value={n.id}>
                {formatPhone(n.phoneE164)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field
        label="Nome que aparece no WhatsApp"
        htmlFor="n-name"
        error={errs.verifiedName}
        hint="Normalmente o nome da empresa do cliente. A Meta revisa esse nome."
      >
        <Input
          id="n-name"
          required
          minLength={3}
          maxLength={120}
          value={verifiedName}
          onChange={(e) => setVerifiedName(e.target.value)}
        />
      </Field>
      {action.error && <ErrorAlert error={action.error} />}
      <Button type="submit" size="lg" loading={action.isPending} disabled={!chosenWaba}>
        {retry ? 'Tentar de novo' : 'Adicionar número à conta do cliente'}
      </Button>
    </form>
  );
}

function RegistrationSteps({ tenantId, data }: { tenantId: string; data: TenantNumber }) {
  const { can } = useAuth();
  const phone = data.phoneNumber;
  const [method, setMethod] = useState<'SMS' | 'VOICE'>('SMS');
  const [code, setCode] = useState('');
  const action = useNumberAction(tenantId);
  if (!phone) return null;
  const step = phone.registrationStatus ?? 'added';
  const base = `/phone-numbers/${phone.id}`;
  const canAct = can('numbers.register');
  // Número da Twilio: só recebe ligação, e a plataforma atende e confirma o código sozinha.
  const auto = data.assignment?.providerKind === 'twilio';
  const cr = data.codeRequest;
  const listening =
    auto &&
    step === 'code_requested' &&
    !!cr &&
    ['waiting', 'listening', 'captured'].includes(cr.status) &&
    new Date(cr.expiresAt) > new Date();

  return (
    <div className="space-y-5">
      <Steps
        steps={['Atribuir', 'Pedir código', 'Confirmar código', 'Ativar']}
        current={STEP_INDEX[step] ?? 1}
      />
      {phone.registrationError && step !== 'registered' && (
        <Alert tone="danger" title="A última tentativa falhou">
          {phone.registrationError}
        </Alert>
      )}
      {action.error && <ErrorAlert error={action.error} />}

      {listening && (
        <Alert tone="info" title="Esperando a ligação da Meta">
          {cr?.status === 'waiting'
            ? 'A Meta vai ligar para o número em instantes. O painel atende, ouve o código e ativa o número sozinho.'
            : 'Ligação atendida: ouvindo o código…'}
        </Alert>
      )}
      {auto && step === 'code_requested' && cr?.status === 'failed' && (
        <Alert tone="danger" title="Não deu para confirmar o código pela ligação">
          {cr.error ?? 'Tente pedir o código de novo.'}
        </Alert>
      )}

      {canAct && auto && (step === 'added' || (step === 'code_requested' && !listening)) && (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            Número da Twilio: a Meta liga com o código, e o painel atende e ativa o número sozinho.
          </p>
          <Button
            variant={step === 'added' ? 'primary' : 'secondary'}
            size={step === 'added' ? 'lg' : 'md'}
            loading={action.isPending && action.variables?.path.endsWith('/request')}
            onClick={() =>
              action.mutate({
                path: `${base}/verification/request`,
                body: { method: 'VOICE', language: 'pt_BR' },
              })
            }
          >
            {step === 'added' ? 'Pedir código por ligação' : 'Pedir outra ligação'}
          </Button>
        </div>
      )}

      {canAct && !auto && (step === 'added' || step === 'code_requested') && (
        <div className="space-y-3">
          <p className="text-sm text-muted">
            {step === 'added'
              ? 'A Meta vai mandar um código de 6 números para este telefone. Como prefere receber?'
              : 'Não chegou? Você pode pedir de novo (por SMS ou ligação).'}
          </p>
          <ChoiceCards
            name="method"
            value={method}
            onChange={setMethod}
            options={[
              { value: 'SMS', title: 'Por SMS' },
              { value: 'VOICE', title: 'Por ligação de voz' },
            ]}
          />
          <Button
            variant={step === 'added' ? 'primary' : 'secondary'}
            size={step === 'added' ? 'lg' : 'md'}
            loading={action.isPending && action.variables?.path.endsWith('/request')}
            onClick={() =>
              action.mutate({
                path: `${base}/verification/request`,
                body: { method, language: 'pt_BR' },
              })
            }
          >
            {step === 'added' ? 'Pedir código' : 'Pedir outro código'}
          </Button>
        </div>
      )}

      {canAct && step === 'code_requested' && !listening && (
        <form
          className="space-y-3 border-t border-line pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            action.mutate({ path: `${base}/verification/verify`, body: { code } });
          }}
        >
          <Field
            label="Código recebido"
            htmlFor="n-code"
            hint="6 números, enviados pela Meta para o telefone."
          >
            <Input
              id="n-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              className="max-w-40 text-center font-mono text-lg tracking-[0.3em]"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            />
          </Field>
          <Button
            type="submit"
            size="lg"
            disabled={code.length !== 6}
            loading={action.isPending && action.variables?.path.endsWith('/verify')}
          >
            Confirmar código
          </Button>
        </form>
      )}

      {canAct && (step === 'code_verified' || step === 'deregistered') && (
        <div className="space-y-3">
          <p className="text-sm text-muted">Código confirmado. Falta ativar o número para envio.</p>
          <Button
            size="lg"
            loading={action.isPending}
            onClick={() => action.mutate({ path: `${base}/register` })}
          >
            Ativar número
          </Button>
        </div>
      )}

      {step === 'registered' && (
        <Alert tone="ok" title="Número pronto para enviar mensagens">
          Ativado em {formatDateTime(phone.registeredAt)}.
        </Alert>
      )}
    </div>
  );
}

/** D-25: o cliente compra o próximo número do estoque; a 1ª mensalidade sai da carteira. */
function BuyForm({
  tenantId,
  data,
  retry,
}: {
  tenantId: string;
  data: TenantNumber;
  retry?: boolean;
}) {
  const paths = usePaths();
  const assets = useAssets(tenantId);
  const wabas = allWabas(assets.data);
  const [wabaId, setWabaId] = useState('');
  const [verifiedName, setVerifiedName] = useState('');
  const action = useNumberAction(tenantId);
  const errs = fieldErrors(action.error);
  const chosenWaba = wabaId || (wabas.length === 1 ? (wabas[0]?.id ?? '') : '');
  const { limit, priceMillis, stockAvailable } = data;
  const full = !retry && limit.max !== null && limit.used >= limit.max;

  if (assets.isPending) return <Loading />;
  if (wabas.length === 0) {
    return (
      <Alert tone="warn" title="Conecte o seu WhatsApp primeiro">
        O número entra na sua conta do WhatsApp Business.{' '}
        <Link className="font-medium underline" to={paths.section(tenantId, 'whatsapp')}>
          Ir para WhatsApp
        </Link>
      </Alert>
    );
  }
  if (priceMillis === null && !retry) {
    return (
      <Alert tone="info" title="Escolha um plano para comprar números">
        A compra de números libera com um plano ativo.
      </Alert>
    );
  }
  if (full) {
    return (
      <Alert tone="info" title={`Seu plano permite até ${limit.max} números`}>
        Você já usa {limit.used}. Mude de plano para ter mais.
      </Alert>
    );
  }
  if (!stockAvailable && !retry) {
    return (
      <Alert tone="info" title="Sem números disponíveis agora">
        Estamos repondo o estoque. Tente de novo mais tarde ou conecte um número seu pela página
        WhatsApp.
      </Alert>
    );
  }

  const price = priceMillis && priceMillis > 0 && !retry ? formatMillis(priceMillis) : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        action.mutate({
          path: '/number/buy',
          body: { wabaId: chosenWaba, verifiedName: verifiedName.trim() },
        });
      }}
      className="space-y-4"
    >
      <p className="text-sm text-muted">
        {retry
          ? 'O número já é seu; falta terminar de colocá-lo na sua conta. Não há nova cobrança.'
          : price
            ? `Mensalidade de ${price} por número. A primeira sai do seu saldo agora.`
            : 'Sem mensalidade no seu plano.'}{' '}
        A Meta liga para o número com o código e o painel ativa sozinho.
      </p>
      {wabas.length > 1 && (
        <Field label="Conta do WhatsApp" htmlFor="b-waba" error={errs.wabaId}>
          <Select
            id="b-waba"
            required
            value={chosenWaba}
            onChange={(e) => setWabaId(e.target.value)}
          >
            <option value="">Escolha…</option>
            {wabas.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name ?? w.metaWabaId}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field
        label="Nome que aparece no WhatsApp"
        htmlFor="b-name"
        error={errs.verifiedName}
        hint="Normalmente o nome da sua empresa. A Meta revisa esse nome."
      >
        <Input
          id="b-name"
          required
          minLength={3}
          maxLength={120}
          value={verifiedName}
          onChange={(e) => setVerifiedName(e.target.value)}
        />
      </Field>
      {action.error && <ErrorAlert error={action.error} />}
      <Button type="submit" size="lg" loading={action.isPending} disabled={!chosenWaba}>
        {retry ? 'Tentar de novo' : price ? `Comprar número por ${price}/mês` : 'Adicionar número'}
      </Button>
    </form>
  );
}

const RECENT_MS = 10 * 60_000;

export function NumberTab({ tenantId }: { tenantId: string }) {
  const { can, kind } = useAuth();
  const isCustomer = kind === 'customer';
  const num = useTenantNumber(tenantId);

  if (num.isPending) return <Loading />;
  if (num.error) return <ErrorAlert error={num.error} retry={() => num.refetch()} />;
  const d = num.data;
  const { assignment, phoneNumber } = d;
  const registered = phoneNumber?.registrationStatus === 'registered';
  // mostra a ativação enquanto não termina (e por alguns minutos depois, para confirmar)
  const showActivation =
    !!assignment &&
    (!registered ||
      (!!phoneNumber?.registeredAt &&
        Date.now() - new Date(phoneNumber.registeredAt).getTime() < RECENT_MS));
  const inActivation = !!assignment && !registered;
  const limitText =
    d.limit.max === null
      ? `${d.limit.used} em uso`
      : `${d.limit.used} de ${d.limit.max} do plano em uso`;

  return (
    <div className="space-y-6">
      {d.numbers.length > 0 && (
        <Card
          title={isCustomer ? 'Números comprados' : 'Números do estoque com este cliente'}
          description={limitText}
        >
          <ul className="divide-y divide-line">
            {d.numbers.map((n) => (
              <li
                key={n.assignmentId}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5"
              >
                <div>
                  <p className="text-sm font-medium text-fg">{formatPhone(n.phoneE164)}</p>
                  <p className="text-xs text-muted">Desde {formatDateTime(n.assignedAt)}</p>
                </div>
                <StatusBadge
                  label={
                    n.phoneNumberId
                      ? registrationStatus(n.registrationStatus)
                      : { text: 'Entrando na conta', tone: 'warn' }
                  }
                />
              </li>
            ))}
          </ul>
        </Card>
      )}

      {assignment && showActivation && (
        <Card
          title={`Ativação do ${formatPhone(phoneNumber?.phoneE164 ?? assignment.phoneE164)}`}
          description="Siga os passos na ordem. Cada passo fala com a Meta na hora."
        >
          {phoneNumber ? (
            <div className="space-y-5">
              <DefinitionList
                items={[
                  ['Nome no WhatsApp', phoneNumber.verifiedName ?? '—'],
                  ['Situação', <StatusBadge key="s" label={phoneStatus(phoneNumber.status)} />],
                ]}
              />
              <RegistrationSteps tenantId={tenantId} data={d} />
            </div>
          ) : (
            <div className="space-y-4">
              <Alert tone="warn" title="O número ainda não entrou na conta do WhatsApp">
                A etapa de adicionar o número na Meta não terminou. Tente de novo.
              </Alert>
              {can('numbers.assign') && <AssignForm tenantId={tenantId} retry />}
              {isCustomer && can('numbers.register') && (
                <BuyForm tenantId={tenantId} data={d} retry />
              )}
            </div>
          )}
        </Card>
      )}

      {!inActivation &&
        (isCustomer ? (
          can('numbers.register') && (
            <Card
              title="Comprar um número"
              description="Um número novo, já pronto para a API oficial, entra na sua conta do WhatsApp. Se preferir usar um número seu, conecte pela página WhatsApp."
            >
              <BuyForm tenantId={tenantId} data={d} />
            </Card>
          )
        ) : (
          <Card
            title="Atribuir um número do estoque"
            description={`Um número do estoque entra na conta do WhatsApp do cliente. ${limitText}.`}
          >
            {can('numbers.assign') ? (
              <AssignForm tenantId={tenantId} />
            ) : (
              <p className="text-sm text-muted">Só a equipe atribui números do estoque.</p>
            )}
          </Card>
        ))}
    </div>
  );
}
