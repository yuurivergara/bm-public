import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CampaignsUnavailable } from '../components/CampaignTable';
import { IconBack } from '../components/icons';
import { MessagePreview } from '../components/MessagePreview';
import {
  Alert,
  Button,
  buttonClass,
  Card,
  Checkbox,
  ChoiceCards,
  DefinitionList,
  EmptyState,
  ErrorAlert,
  Field,
  Input,
  Loading,
  PageHeader,
  Select,
  StatusBadge,
  Steps,
} from '../components/ui';
import { api, errorMessage, isNotFound } from '../lib/api';
import { useAuth } from '../lib/auth';
import { daysNeeded } from '../lib/campaigns';
import {
  formatDate,
  formatDateTime,
  formatMaskedPhone,
  formatMillis,
  formatNumber,
  formatPhone,
  plural,
} from '../lib/format';
import { qualityRating, tenantStatus } from '../lib/labels';
import {
  HOURS,
  hourLabel,
  localInput,
  type Pace,
  paceErrors,
  paceSummary,
  posInt,
} from '../lib/pace';
import { usePaths } from '../lib/paths';
import {
  connectedPhones,
  keys,
  tenantPath,
  useAllTenants,
  useAssets,
  useCapacity,
  useLists,
  useTemplates,
} from '../lib/queries';
import {
  bindingErrors,
  type HeaderMedia,
  mediaName,
  mergeNeeds,
  paramsErrors,
  positionalVariables,
  renderTemplate,
  resolveBinding,
  templateBody,
  templateButtons,
  templateFooter,
  templateHeader,
  templateNeeds,
} from '../lib/templates';
import type {
  Campaign,
  CampaignEstimate,
  ListMember,
  Template,
  TemplateParams,
  VariableBinding,
} from '../lib/types';

const STEPS = ['Cliente', 'Números', 'Lista', 'Modelo', 'Variáveis', 'Ritmo', 'Revisar'];

function NavButtons({
  onBack,
  onNext,
  nextDisabled,
  nextText = 'Continuar',
}: {
  onBack?: () => void;
  onNext: () => void;
  nextDisabled?: boolean;
  nextText?: string;
}) {
  return (
    <div className="mt-6 flex flex-wrap gap-2">
      <Button size="lg" disabled={nextDisabled} onClick={onNext}>
        {nextText}
      </Button>
      {onBack && (
        <Button size="lg" variant="ghost" onClick={onBack}>
          Voltar
        </Button>
      )}
    </div>
  );
}

export function NewCampaignPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const paths = usePaths();
  const { tenant: ownTenant, kind } = useAuth();
  const isCustomer = kind === 'customer';
  // a lista de empresas é só da equipe da plataforma
  const tenants = useAllTenants(!isCustomer);
  // cliente dispara só pela própria empresa: pula a escolha do cliente
  const fixedTenant = params.get('cliente') ?? ownTenant?.tenantId ?? '';
  const [step, setStep] = useState(fixedTenant ? 1 : 0);
  const [tenantId, setTenantId] = useState(fixedTenant);
  const [phoneIds, setPhoneIds] = useState<string[]>([]);
  const [caps, setCaps] = useState<Record<string, string>>({});
  const [listId, setListId] = useState(params.get('lista') ?? '');
  const [templateId, setTemplateId] = useState('');
  const [abOn, setAbOn] = useState(false);
  const [templateBId, setTemplateBId] = useState('');
  const [abSplit, setAbSplit] = useState(50);
  const [tparams, setTparams] = useState<TemplateParams>({});
  const [pace, setPace] = useState<Pace>(() => ({
    when: 'now',
    scheduledAt: localInput(new Date(Date.now() + 60 * 60_000)),
    waves: false,
    batchSize: '500',
    batchInterval: '30',
    dailyCap: '',
    window: false,
    windowStart: 9,
    windowEnd: 20,
  }));
  const setPaceField = <K extends keyof Pace>(k: K, v: Pace[K]) =>
    setPace((p) => ({ ...p, [k]: v }));
  const [bindings, setBindings] = useState<Record<string, VariableBinding>>({});
  const [sampleIdx, setSampleIdx] = useState(0);
  const [name, setName] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const enabled = !!tenantId;
  const assets = useAssets(tenantId, enabled);
  const capacity = useCapacity(tenantId, enabled);
  const lists = useLists(tenantId, enabled);
  const templates = useTemplates(tenantId, enabled);
  const members = useQuery({
    queryKey: ['members', tenantId, listId, 100],
    queryFn: () =>
      api
        .get<{ data: ListMember[] }>(`${tenantPath(tenantId)}/lists/${listId}/members`, {
          limit: 100,
        })
        .then((r) => r.data),
    enabled: !!tenantId && !!listId,
  });

  const tenant = isCustomer
    ? ownTenant && { id: ownTenant.tenantId, name: ownTenant.tenantName }
    : tenants.data?.find((t) => t.id === tenantId);
  const assetPhones = connectedPhones(assets.data);
  const phones = useMemo(() => {
    if (capacity.data?.phoneNumbers.length) {
      return capacity.data.phoneNumbers.map((p) => {
        const a = assetPhones.find((x) => x.id === p.id);
        return {
          id: p.id,
          display: p.displayPhone,
          quality: p.qualityRating,
          wabaId: a?.wabaId,
          verifiedName: a?.verifiedName ?? null,
        };
      });
    }
    return assetPhones
      .filter((p) => p.status === 'connected')
      .map((p) => ({
        id: p.id,
        display: p.displayPhoneNumber ?? formatPhone(p.phoneE164),
        quality: p.qualityRating,
        wabaId: p.wabaId,
        verifiedName: p.verifiedName,
      }));
  }, [capacity.data, assetPhones]);
  const selected = phones.filter((p) => phoneIds.includes(p.id));
  const phone = selected[0];
  const list = lists.data?.find((l) => l.id === listId);
  const approved = (templates.data ?? []).filter(
    (t) => t.status === 'APPROVED' && (!phone?.wabaId || t.wabaId === phone.wabaId),
  );
  const template = approved.find((t) => t.id === templateId);
  const templateB = abOn ? approved.find((t) => t.id === templateBId) : undefined;
  const body = template ? templateBody(template) : '';
  const vars = [
    ...new Set([
      ...positionalVariables(body),
      ...(templateB ? positionalVariables(templateBody(templateB)) : []),
    ]),
  ].sort((x, y) => Number(x) - Number(y));
  const capErrors = Object.fromEntries(
    phoneIds
      .filter((id) => (caps[id] ?? '').trim() && !posInt(caps[id] ?? ''))
      .map((id) => [id, 'Use um número inteiro maior que zero']),
  );
  const pErrors = paceErrors(pace);
  const needs = template
    ? mergeNeeds(templateNeeds(template), templateB ? templateNeeds(templateB) : undefined)
    : undefined;
  const hasExtras =
    !!needs && (!!needs.headerMedia || needs.urlButtons.length > 0 || needs.copyCode !== null);
  const tErrors = needs ? paramsErrors(needs, tparams) : {};
  const varsStep = vars.length > 0 || hasExtras;
  /** Só os parâmetros que o(s) modelo(s) pedem. */
  const cleanParams = (): TemplateParams | undefined => {
    if (!needs || !hasExtras) return undefined;
    return {
      ...(needs.headerMedia ? { headerMediaLink: tparams.headerMediaLink?.trim() } : {}),
      ...(needs.urlButtons.length
        ? {
            buttonUrl: Object.fromEntries(
              needs.urlButtons.map((u) => [String(u.index), tparams.buttonUrl?.[String(u.index)]]),
            ) as Record<string, VariableBinding>,
          }
        : {}),
      ...(needs.copyCode !== null ? { couponCode: tparams.couponCode?.trim() } : {}),
    };
  };
  const attrKeys = useMemo(
    () => [...new Set((members.data ?? []).flatMap((m) => Object.keys(m.attributes ?? {})))].sort(),
    [members.data],
  );
  const withName = (members.data ?? []).filter((m) => m.name);
  const samples = withName.length ? withName : (members.data ?? []);
  const sample = samples.length ? samples[sampleIdx % samples.length] : undefined;
  const values = Object.fromEntries(vars.map((v) => [v, resolveBinding(bindings[v], sample)]));
  const bErrors = bindingErrors(vars, bindings);

  // seleção automática quando só há uma opção
  useEffect(() => {
    if (!phoneIds.length && phones.length === 1 && phones[0]) setPhoneIds([phones[0].id]);
  }, [phones, phoneIds.length]);
  // padrão das variáveis: {{1}} = nome (se a lista tiver nomes), as demais em branco
  useEffect(() => {
    if (!template) return;
    setBindings((prev) => {
      const next: Record<string, VariableBinding> = {};
      const all = new Set([
        ...positionalVariables(templateBody(template)),
        ...(templateB ? positionalVariables(templateBody(templateB)) : []),
      ]);
      for (const v of all) {
        next[v] =
          prev[v] ??
          (v === '1' && withName.length ? { source: 'name' } : { source: 'fixed', value: '' });
      }
      return next;
    });
  }, [template, templateB, withName.length]);
  useEffect(() => {
    if (template && list && !name) {
      setName(
        `${template.name} · ${list.name} · ${formatDate(new Date().toISOString())}`.slice(0, 120),
      );
    }
  }, [template, list, name]);

  const create = useMutation({
    mutationFn: async () => {
      const c = await api.post<Campaign>(`${tenantPath(tenantId)}/campaigns`, {
        name: name.trim(),
        listId,
        templateId,
        phoneNumbers: phoneIds.map((id) => ({
          phoneNumberId: id,
          cap: phoneIds.length > 1 ? posInt(caps[id] ?? '') : null,
        })),
        variables: bindings,
        templateParams: cleanParams(),
        templateBId: templateB ? templateB.id : null,
        abSplit: templateB ? abSplit : null,
        scheduledAt: pace.when === 'schedule' ? new Date(pace.scheduledAt).toISOString() : null,
        batchSize: pace.waves ? posInt(pace.batchSize) : null,
        batchIntervalMinutes: pace.waves ? posInt(pace.batchInterval) : null,
        dailyCap: posInt(pace.dailyCap),
        windowStartHour: pace.window ? pace.windowStart : null,
        windowEndHour: pace.window ? pace.windowEnd : null,
      });
      try {
        await api.post<Campaign>(`${tenantPath(tenantId)}/campaigns/${c.id}/start`);
        return { campaign: c, startError: undefined as string | undefined };
      } catch (err) {
        return { campaign: c, startError: errorMessage(err) };
      }
    },
    onSuccess: ({ campaign, startError }) => {
      qc.invalidateQueries({ queryKey: keys.campaigns(tenantId) });
      navigate(paths.campaign(tenantId, campaign.id), { state: { startError } });
    },
  });

  const header = (
    <PageHeader
      back={
        <Link
          to={paths.campaigns()}
          className="inline-flex items-center gap-1 text-sm text-muted hover:text-fg"
        >
          <IconBack className="size-4" /> Disparos
        </Link>
      }
      title="Novo disparo"
      description={
        tenant && !isCustomer
          ? `Cliente: ${tenant.name}`
          : 'Siga os passos. Você revisa tudo antes de enviar.'
      }
    />
  );

  if (!isCustomer && tenants.isPending)
    return (
      <>
        {header}
        <Loading />
      </>
    );
  if (!isCustomer && tenants.error)
    return (
      <>
        {header}
        <ErrorAlert error={tenants.error} />
      </>
    );

  const changeTenant = (id: string) => {
    setTenantId(id);
    setPhoneIds([]);
    setCaps({});
    setListId('');
    setTemplateId('');
    setTemplateBId('');
    setAbOn(false);
    setBindings({});
  };

  return (
    <div className="mx-auto max-w-3xl">
      {header}
      <Steps steps={isCustomer ? STEPS.slice(1) : STEPS} current={isCustomer ? step - 1 : step} />

      {step === 0 && (
        <Card title="Para qual cliente é o disparo?">
          {!tenants.data?.length ? (
            <EmptyState
              title="Nenhum cliente cadastrado"
              action={
                <Link className={buttonClass()} to="/admin/clientes">
                  Cadastrar cliente
                </Link>
              }
            />
          ) : (
            <>
              <Field label="Cliente" htmlFor="nc-tenant">
                <Select
                  id="nc-tenant"
                  value={tenantId}
                  onChange={(e) => changeTenant(e.target.value)}
                >
                  <option value="">Escolha o cliente…</option>
                  {(tenants.data ?? [])
                    .filter((t) => t.status !== 'offboarded')
                    .map((t) => (
                      <option key={t.id} value={t.id} disabled={t.status === 'paused'}>
                        {t.name}
                        {t.status !== 'active'
                          ? ` (${tenantStatus(t.status).text.toLowerCase()})`
                          : ''}
                      </option>
                    ))}
                </Select>
              </Field>
              <NavButtons nextDisabled={!tenantId} onNext={() => setStep(1)} />
            </>
          )}
        </Card>
      )}

      {step === 1 && (
        <Card
          title="Por quais números de WhatsApp enviar?"
          description="Com mais de um número, a lista é dividida entre eles. Se um número tiver problema, só ele pausa."
        >
          {assets.isPending || (capacity.isPending && !capacity.error) ? (
            <Loading />
          ) : isNotFound(capacity.error) && isNotFound(assets.error) ? (
            <CampaignsUnavailable />
          ) : phones.length === 0 ? (
            <Alert tone="warn" title="Este cliente ainda não tem número de WhatsApp conectado">
              <Link className="font-medium underline" to={paths.section(tenantId, 'whatsapp')}>
                Conectar o WhatsApp do cliente
              </Link>
            </Alert>
          ) : (
            <div className="grid gap-2">
              {phones.map((p) => {
                const on = phoneIds.includes(p.id);
                const blocked = p.quality === 'RED';
                return (
                  <div
                    key={p.id}
                    className={`rounded-xl border p-3.5 ${on ? 'border-accent bg-accent-soft' : 'border-line bg-surface'}`}
                  >
                    <Checkbox
                      id={`nc-phone-${p.id}`}
                      checked={on}
                      onChange={(v) =>
                        setPhoneIds((ids) => (v ? [...ids, p.id] : ids.filter((x) => x !== p.id)))
                      }
                      label={
                        <span className="flex flex-wrap items-center gap-2 font-medium">
                          {p.display}
                          <StatusBadge label={qualityRating(p.quality)} />
                        </span>
                      }
                      description={
                        blocked
                          ? 'Qualidade baixa: evite usar este número até ela melhorar.'
                          : (p.verifiedName ?? undefined)
                      }
                    />
                    {on && phoneIds.length > 1 && (
                      <div className="mt-3 pl-8">
                        <Field
                          label="Máximo de mensagens por este número"
                          optional
                          htmlFor={`nc-cap-${p.id}`}
                          error={showErrors ? capErrors[p.id] : undefined}
                        >
                          <Input
                            id={`nc-cap-${p.id}`}
                            inputMode="numeric"
                            placeholder="Sem máximo"
                            value={caps[p.id] ?? ''}
                            onChange={(e) =>
                              setCaps((c) => ({ ...c, [p.id]: e.target.value.replace(/\D/g, '') }))
                            }
                          />
                        </Field>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          <NavButtons
            onBack={fixedTenant ? undefined : () => setStep(0)}
            nextDisabled={!phoneIds.length}
            onNext={() => {
              setShowErrors(true);
              if (!Object.keys(capErrors).length) {
                setShowErrors(false);
                setStep(2);
              }
            }}
          />
        </Card>
      )}

      {step === 2 && (
        <Card title="Para qual lista de contatos?">
          {lists.isPending ? (
            <Loading />
          ) : lists.error ? (
            <ErrorAlert error={lists.error} />
          ) : lists.data.filter((l) => l.size > 0).length === 0 ? (
            <EmptyState
              title="Nenhuma lista com contatos"
              description="Importe uma planilha para este cliente primeiro."
              action={
                <Link className={buttonClass()} to={paths.importContacts(tenantId)}>
                  Importar planilha
                </Link>
              }
            />
          ) : (
            <ChoiceCards
              name="nc-list"
              value={listId}
              onChange={(id) => {
                setListId(id);
                setSampleIdx(0);
              }}
              options={lists.data
                .filter((l) => l.size > 0)
                .map((l) => ({
                  value: l.id,
                  title: l.name,
                  description: `${plural(l.size, 'contato')} · criada em ${formatDate(l.createdAt)}`,
                }))}
            />
          )}
          <NavButtons onBack={() => setStep(1)} nextDisabled={!list} onNext={() => setStep(3)} />
        </Card>
      )}

      {step === 3 && (
        <Card
          title="Qual mensagem enviar?"
          description="Só aparecem modelos já aprovados pela Meta."
        >
          {templates.isPending ? (
            <Loading />
          ) : templates.error ? (
            <ErrorAlert error={templates.error} />
          ) : approved.length === 0 ? (
            <EmptyState
              title="Nenhum modelo aprovado"
              description="Crie um modelo e aguarde a aprovação da Meta (ou sincronize se já foi aprovado)."
              action={
                <Link className={buttonClass()} to={paths.section(tenantId, 'modelos')}>
                  Ver modelos do cliente
                </Link>
              }
            />
          ) : (
            <div className="space-y-3">
              {approved.map((t: Template) => {
                const why = templateNeeds(t).unsupported;
                return (
                  <label
                    key={t.id}
                    htmlFor={`nc-t-${t.id}`}
                    className={`block rounded-xl border p-3.5 ${why ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} ${templateId === t.id ? 'border-accent bg-accent-soft' : 'border-line hover:bg-subtle'}`}
                  >
                    <span className="flex items-center gap-3">
                      <input
                        id={`nc-t-${t.id}`}
                        type="radio"
                        name="nc-template"
                        checked={templateId === t.id}
                        disabled={!!why}
                        onChange={() => setTemplateId(t.id)}
                        className="size-4 accent-[var(--accent)]"
                      />
                      <span className="font-medium text-fg">{t.name}</span>
                      <span className="text-xs text-muted">{t.language}</span>
                    </span>
                    {why && <span className="mt-1 block text-xs text-warn">{why}</span>}
                    <MessagePreview
                      className="mt-3"
                      media={templateNeeds(t).headerMedia}
                      header={templateHeader(t)}
                      body={templateBody(t)}
                      footer={templateFooter(t)}
                      buttons={templateButtons(t)}
                    />
                  </label>
                );
              })}
            </div>
          )}
          {template && approved.length > 1 && (
            <div className="mt-5 space-y-3 rounded-xl border border-line p-3.5">
              <Checkbox
                id="nc-ab"
                checked={abOn}
                onChange={setAbOn}
                label="Comparar com outro modelo (teste A/B)"
                description="Parte da lista recebe cada modelo. O relatório mostra qual teve mais leituras."
              />
              {abOn && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Modelo B" htmlFor="nc-template-b">
                    <Select
                      id="nc-template-b"
                      value={templateBId}
                      onChange={(e) => setTemplateBId(e.target.value)}
                    >
                      <option value="">Escolha o modelo B…</option>
                      {approved
                        .filter((t) => t.id !== templateId && !templateNeeds(t).unsupported)
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.language})
                          </option>
                        ))}
                    </Select>
                  </Field>
                  <Field
                    label={`Divisão: ${abSplit}% modelo A, ${100 - abSplit}% modelo B`}
                    htmlFor="nc-ab-split"
                  >
                    <input
                      id="nc-ab-split"
                      type="range"
                      min={10}
                      max={90}
                      step={5}
                      value={abSplit}
                      onChange={(e) => setAbSplit(Number(e.target.value))}
                      className="mt-2 w-full accent-[var(--accent)]"
                    />
                  </Field>
                  {templateB && (
                    <div className="sm:col-span-2">
                      <p className="mb-2 text-sm font-medium text-fg">Modelo B</p>
                      <MessagePreview
                        media={templateNeeds(templateB).headerMedia}
                        header={templateHeader(templateB)}
                        body={templateBody(templateB)}
                        footer={templateFooter(templateB)}
                        buttons={templateButtons(templateB)}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
          <NavButtons
            onBack={() => setStep(2)}
            nextDisabled={!template || (abOn && !templateB)}
            onNext={() => setStep(varsStep ? 4 : 5)}
          />
        </Card>
      )}

      {step === 4 && template && (
        <Card
          title="Preencha as partes variáveis"
          description="Escolha o que entra em cada {{número}} da mensagem e complete o que o modelo pede."
        >
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="space-y-5">
              {vars.map((v) => {
                const b = bindings[v] ?? { source: 'fixed' as const, value: '' };
                const set = (nb: VariableBinding) => setBindings((all) => ({ ...all, [v]: nb }));
                return (
                  <fieldset key={v} className="space-y-2 rounded-xl border border-line p-3.5">
                    <legend className="px-1 text-sm font-semibold text-fg">{`{{${v}}}`}</legend>
                    <Select
                      aria-label={`O que vai em {{${v}}}`}
                      value={b.source}
                      onChange={(e) => {
                        const source = e.target.value as VariableBinding['source'];
                        set(
                          source === 'name'
                            ? { source }
                            : { source, value: source === 'attribute' ? (attrKeys[0] ?? '') : '' },
                        );
                      }}
                    >
                      <option value="name">Nome do contato</option>
                      <option value="attribute" disabled={attrKeys.length === 0}>
                        Coluna da planilha
                        {attrKeys.length === 0 ? ' (a lista não tem colunas extras)' : ''}
                      </option>
                      <option value="fixed">Texto fixo (igual para todos)</option>
                    </Select>
                    {b.source === 'attribute' && (
                      <Select
                        aria-label="Coluna da planilha"
                        value={b.value ?? ''}
                        onChange={(e) => set({ source: 'attribute', value: e.target.value })}
                      >
                        {attrKeys.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </Select>
                    )}
                    {b.source === 'fixed' && (
                      <Input
                        aria-label={`Texto fixo para {{${v}}}`}
                        placeholder="Ex.: 20% de desconto"
                        maxLength={1000}
                        value={b.value ?? ''}
                        onChange={(e) => set({ source: 'fixed', value: e.target.value })}
                      />
                    )}
                    {b.source === 'name' && withName.length === 0 && members.data && (
                      <p className="text-xs text-warn">
                        Os contatos desta lista não têm nome. Prefira um texto fixo.
                      </p>
                    )}
                    {showErrors && bErrors[v] && (
                      <p className="text-xs font-medium text-danger">{bErrors[v]}</p>
                    )}
                  </fieldset>
                );
              })}
              {needs?.headerMedia && (
                <Field
                  label={`Link ${mediaName(needs.headerMedia)} do cabeçalho`}
                  htmlFor="nc-media"
                  hint="Um link público https. O WhatsApp baixa o arquivo na hora do envio."
                  error={showErrors ? tErrors.headerMediaLink : undefined}
                >
                  <Input
                    id="nc-media"
                    inputMode="url"
                    placeholder="https://"
                    value={tparams.headerMediaLink ?? ''}
                    onChange={(e) => setTparams((p) => ({ ...p, headerMediaLink: e.target.value }))}
                  />
                </Field>
              )}
              {needs?.urlButtons.map((u) => {
                const key = String(u.index);
                const b = tparams.buttonUrl?.[key] ?? { source: 'fixed' as const, value: '' };
                const set = (nb: VariableBinding) =>
                  setTparams((p) => ({ ...p, buttonUrl: { ...p.buttonUrl, [key]: nb } }));
                return (
                  <fieldset key={key} className="space-y-2 rounded-xl border border-line p-3.5">
                    <legend className="px-1 text-sm font-semibold text-fg">Botão “{u.text}”</legend>
                    <p className="break-all text-xs text-muted">{u.url}</p>
                    <Select
                      aria-label={`O que vai no fim do link do botão ${u.text}`}
                      value={b.source}
                      onChange={(e) => {
                        const source = e.target.value as VariableBinding['source'];
                        set(
                          source === 'name'
                            ? { source }
                            : { source, value: source === 'attribute' ? (attrKeys[0] ?? '') : '' },
                        );
                      }}
                    >
                      <option value="fixed">Texto fixo (igual para todos)</option>
                      <option value="attribute" disabled={attrKeys.length === 0}>
                        Coluna da planilha
                      </option>
                    </Select>
                    {b.source === 'attribute' && (
                      <Select
                        aria-label="Coluna da planilha para o link"
                        value={b.value ?? ''}
                        onChange={(e) => set({ source: 'attribute', value: e.target.value })}
                      >
                        {attrKeys.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </Select>
                    )}
                    {b.source === 'fixed' && (
                      <Input
                        aria-label={`Fim do link do botão ${u.text}`}
                        placeholder="Ex.: natal-2026"
                        maxLength={200}
                        value={b.value ?? ''}
                        onChange={(e) => set({ source: 'fixed', value: e.target.value })}
                      />
                    )}
                    {showErrors && tErrors[`buttonUrl.${u.index}`] && (
                      <p className="text-xs font-medium text-danger">
                        {tErrors[`buttonUrl.${u.index}`]}
                      </p>
                    )}
                  </fieldset>
                );
              })}
              {needs && needs.copyCode !== null && (
                <Field
                  label="Código do cupom"
                  htmlFor="nc-coupon"
                  hint="Aparece no botão de copiar. Até 20 caracteres."
                  error={showErrors ? tErrors.couponCode : undefined}
                >
                  <Input
                    id="nc-coupon"
                    maxLength={20}
                    placeholder="NATAL20"
                    value={tparams.couponCode ?? ''}
                    onChange={(e) => setTparams((p) => ({ ...p, couponCode: e.target.value }))}
                  />
                </Field>
              )}
            </div>
            <div className="space-y-2">
              <p className="text-sm font-medium text-fg">Como fica a mensagem</p>
              <MessagePreview
                media={needs?.headerMedia}
                header={templateHeader(template)}
                body={renderTemplate(body, values)}
                footer={templateFooter(template)}
                buttons={templateButtons(template)}
              />
              {sample ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                  <span>
                    Exemplo com o contato {sample.name ?? 'sem nome'} (
                    {formatMaskedPhone(sample.phoneMasked)})
                  </span>
                  {samples.length > 1 && (
                    <button
                      type="button"
                      className="font-medium text-accent hover:underline"
                      onClick={() => setSampleIdx((i) => i + 1)}
                    >
                      Ver outro exemplo
                    </button>
                  )}
                </div>
              ) : members.isPending ? (
                <p className="text-xs text-muted">Carregando contatos de exemplo…</p>
              ) : null}
            </div>
          </div>
          <NavButtons
            onBack={() => setStep(3)}
            onNext={() => {
              setShowErrors(true);
              if (Object.keys(bErrors).length === 0 && Object.keys(tErrors).length === 0) {
                setShowErrors(false);
                setStep(5);
              }
            }}
          />
        </Card>
      )}

      {step === 5 && (
        <Card
          title="Quando e em que ritmo enviar?"
          description="Horários no fuso de Brasília. O limite diário da Meta continua valendo por cima disso."
        >
          <div className="space-y-5">
            <ChoiceCards
              name="nc-when"
              value={pace.when}
              onChange={(v) => setPaceField('when', v)}
              options={[
                { value: 'now', title: 'Começar agora' },
                {
                  value: 'schedule',
                  title: 'Agendar',
                  description: 'Começa sozinho no horário escolhido.',
                },
              ]}
            />
            {pace.when === 'schedule' && (
              <Field
                label="Data e hora de início"
                htmlFor="nc-at"
                error={showErrors ? pErrors.scheduledAt : undefined}
              >
                <Input
                  id="nc-at"
                  type="datetime-local"
                  value={pace.scheduledAt}
                  min={localInput(new Date())}
                  onChange={(e) => setPaceField('scheduledAt', e.target.value)}
                />
              </Field>
            )}

            <div className="space-y-3 rounded-xl border border-line p-3.5">
              <Checkbox
                id="nc-waves"
                checked={pace.waves}
                onChange={(v) => setPaceField('waves', v)}
                label="Enviar em ondas"
                description="Manda um lote, espera, manda o próximo. Bom para o atendimento dar conta das respostas."
              />
              {pace.waves && (
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field
                    label="Mensagens por onda"
                    htmlFor="nc-batch"
                    error={showErrors ? pErrors.batchSize : undefined}
                  >
                    <Input
                      id="nc-batch"
                      inputMode="numeric"
                      value={pace.batchSize}
                      onChange={(e) => setPaceField('batchSize', e.target.value.replace(/\D/g, ''))}
                    />
                  </Field>
                  <Field
                    label="Intervalo entre ondas (minutos)"
                    htmlFor="nc-interval"
                    error={showErrors ? pErrors.batchInterval : undefined}
                  >
                    <Input
                      id="nc-interval"
                      inputMode="numeric"
                      value={pace.batchInterval}
                      onChange={(e) =>
                        setPaceField('batchInterval', e.target.value.replace(/\D/g, ''))
                      }
                    />
                  </Field>
                </div>
              )}
            </div>

            <Field
              label="Máximo por dia"
              optional
              htmlFor="nc-daily"
              hint="Para espalhar uma lista grande por vários dias."
              error={showErrors ? pErrors.dailyCap : undefined}
            >
              <Input
                id="nc-daily"
                inputMode="numeric"
                placeholder="Sem máximo"
                value={pace.dailyCap}
                onChange={(e) => setPaceField('dailyCap', e.target.value.replace(/\D/g, ''))}
              />
            </Field>

            <div className="space-y-3 rounded-xl border border-line p-3.5">
              <Checkbox
                id="nc-window"
                checked={pace.window}
                onChange={(v) => setPaceField('window', v)}
                label="Enviar só em um horário do dia"
                description="Fora da janela o disparo espera e continua no dia seguinte."
              />
              {pace.window && (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Das" htmlFor="nc-from">
                    <Select
                      id="nc-from"
                      value={pace.windowStart}
                      onChange={(e) => setPaceField('windowStart', Number(e.target.value))}
                    >
                      {HOURS.slice(0, 24).map((h) => (
                        <option key={h} value={h}>
                          {hourLabel(h)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Até"
                    htmlFor="nc-to"
                    error={showErrors ? pErrors.window : undefined}
                  >
                    <Select
                      id="nc-to"
                      value={pace.windowEnd}
                      onChange={(e) => setPaceField('windowEnd', Number(e.target.value))}
                    >
                      {HOURS.slice(1).map((h) => (
                        <option key={h} value={h}>
                          {hourLabel(h)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              )}
            </div>
          </div>
          <NavButtons
            onBack={() => setStep(varsStep ? 4 : 3)}
            onNext={() => {
              setShowErrors(true);
              if (Object.keys(pErrors).length === 0) {
                setShowErrors(false);
                setStep(6);
              }
            }}
          />
        </Card>
      )}

      {step === 6 && template && list && (
        <ReviewStep
          tenantId={tenantId}
          tenantName={tenant?.name ?? ''}
          phones={selected.map((p) => ({
            id: p.id,
            display: p.display,
            cap: posInt(caps[p.id] ?? ''),
          }))}
          listId={list.id}
          listName={list.name}
          total={list.size}
          template={template}
          templateB={templateB}
          abSplit={abSplit}
          bindings={bindings}
          templateParams={cleanParams()}
          media={needs?.headerMedia ?? null}
          preview={renderTemplate(body, values)}
          capacity={capacity.data}
          capacityError={capacity.error}
          pace={pace}
          name={name}
          setName={setName}
          onBack={() => setStep(5)}
          onSubmit={() => create.mutate()}
          submitting={create.isPending}
          error={create.error}
        />
      )}
    </div>
  );
}

function ReviewStep(props: {
  tenantId: string;
  tenantName: string;
  phones: { id: string; display: string; cap: number | null }[];
  listId: string;
  listName: string;
  total: number;
  template: Template;
  templateB?: Template;
  abSplit: number;
  bindings: Record<string, VariableBinding>;
  templateParams?: TemplateParams;
  media: HeaderMedia | null;
  preview: string;
  capacity?: { limit: number | null; available: number | null; used24h: number };
  capacityError: unknown;
  pace: Pace;
  name: string;
  setName: (v: string) => void;
  onBack: () => void;
  onSubmit: () => void;
  submitting: boolean;
  error: unknown;
}) {
  const { capacity, pace } = props;
  const { kind } = useAuth();
  const estimate = useQuery({
    queryKey: ['campaign-estimate', props.tenantId, props.listId],
    queryFn: () =>
      api.get<CampaignEstimate>(`${tenantPath(props.tenantId)}/campaigns/estimate`, {
        listId: props.listId,
      }),
  });
  const total = estimate.data?.audience ?? props.total;
  const days =
    capacity && capacity.limit !== null && capacity.available !== null
      ? daysNeeded(total, capacity.available, capacity.limit)
      : capacity
        ? 1 // limite ilimitado
        : undefined;
  const est = estimate.data;
  const short = est && est.costMillis !== null && !est.enough;
  const walletPath =
    kind === 'customer' ? '/cobranca' : `/admin/clientes/${props.tenantId}/cobranca`;
  const scheduled = pace.when === 'schedule';
  return (
    <div className="space-y-6">
      <Card title="Revise antes de disparar">
        <DefinitionList
          items={[
            ['Empresa', props.tenantName],
            [
              props.phones.length > 1 ? 'Números de envio' : 'Número de envio',
              <span key="p" className="block space-y-0.5">
                {props.phones.map((p) => (
                  <span key={p.id} className="block">
                    {p.display}
                    {p.cap ? ` (até ${formatNumber(p.cap)})` : ''}
                  </span>
                ))}
              </span>,
            ],
            ['Lista', props.listName],
            [
              'Vão receber',
              estimate.isPending
                ? 'Calculando…'
                : `${plural(total, 'contato')}${total < props.total ? ` (de ${formatNumber(props.total)}; os demais pediram para sair ou são inválidos)` : ''}`,
            ],
            [
              'Modelo',
              props.templateB
                ? `A: ${props.template.name} (${props.abSplit}%) · B: ${props.templateB.name} (${100 - props.abSplit}%)`
                : props.template.name,
            ],
            ['Ritmo', paceSummary(pace)],
            [
              'Custo estimado',
              est
                ? est.priceMillis === null
                  ? 'Sem plano ativo'
                  : est.priceMillis === 0
                    ? 'Sem cobrança por mensagem'
                    : `${formatMillis(est.costMillis)} (${formatMillis(est.priceMillis, true)} por mensagem)`
                : '—',
            ],
            ['Saldo da carteira', est ? formatMillis(est.balanceMillis) : '—'],
            [
              'Capacidade disponível hoje',
              capacity
                ? capacity.limit === null || capacity.available === null
                  ? 'Sem limite diário'
                  : `${formatNumber(capacity.available)} de ${formatNumber(capacity.limit)} conversas`
                : 'Não informada',
            ],
          ]}
        />
        <div className="mt-5">
          <MessagePreview
            media={props.media}
            body={props.preview}
            header={templateHeader(props.template)}
            footer={templateFooter(props.template)}
            buttons={templateButtons(props.template)}
          />
        </div>
      </Card>

      {est?.reason ? (
        <Alert tone="warn" title="Não dá para disparar ainda">
          {est.reason}
        </Alert>
      ) : short ? (
        <Alert tone="warn" title="Saldo insuficiente para este disparo">
          Faltam {formatMillis((est.costMillis ?? 0) - est.balanceMillis)}. O valor é reservado no
          início e o que não for enviado volta para a carteira.{' '}
          <Link className="font-medium underline" to={walletPath}>
            Ver carteira
          </Link>
        </Alert>
      ) : null}
      {capacity && capacity.available !== null && total > capacity.available && (
        <Alert tone="warn" title="Este envio vai levar mais de um dia">
          A lista tem {formatNumber(total)} contatos e hoje dá para enviar{' '}
          {formatNumber(Math.max(0, capacity.available))} (limite da Meta para este cliente).{' '}
          {days !== undefined && Number.isFinite(days) ? `Previsão: cerca de ${days} dias.` : ''}
        </Alert>
      )}
      {props.capacityError && !isNotFound(props.capacityError) ? (
        <ErrorAlert error={props.capacityError} />
      ) : null}

      <TestSend
        tenantId={props.tenantId}
        phoneNumberId={props.phones[0]?.id ?? ''}
        templates={props.templateB ? [props.template, props.templateB] : [props.template]}
        bindings={props.bindings}
        templateParams={props.templateParams}
      />

      <Card>
        <div className="space-y-4">
          <Field label="Nome do disparo" htmlFor="nc-name" hint="Só para vocês acharem depois.">
            <Input
              id="nc-name"
              maxLength={120}
              value={props.name}
              onChange={(e) => props.setName(e.target.value)}
            />
          </Field>
          {props.error ? <ErrorAlert error={props.error} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              size="lg"
              loading={props.submitting}
              disabled={!props.name.trim() || !!est?.reason || !!short}
              onClick={props.onSubmit}
            >
              {scheduled
                ? `Agendar para ${formatDateTime(new Date(pace.scheduledAt).toISOString())}`
                : `Disparar agora para ${plural(total, 'contato')}`}
            </Button>
            <Button size="lg" variant="ghost" onClick={props.onBack}>
              Voltar
            </Button>
          </div>
          <p className="text-xs text-muted">
            Contatos que pediram para sair são pulados automaticamente. Você pode pausar ou
            finalizar a qualquer momento; o que não for enviado volta para a carteira.
          </p>
        </div>
      </Card>
    </div>
  );
}

/** Manda o modelo para o WhatsApp do próprio usuário, para conferir como chega. */
function TestSend(props: {
  tenantId: string;
  phoneNumberId: string;
  templates: Template[];
  bindings: Record<string, VariableBinding>;
  templateParams?: TemplateParams;
}) {
  const [to, setTo] = useState('');
  const [which, setWhich] = useState(props.templates[0]?.id ?? '');
  const send = useMutation({
    mutationFn: () =>
      api.post<{ to: string; costMillis: number }>(`${tenantPath(props.tenantId)}/messages/test`, {
        phoneNumberId: props.phoneNumberId,
        templateId: which,
        to,
        variables: props.bindings,
        templateParams: props.templateParams,
      }),
  });
  return (
    <Card
      title="Enviar um teste"
      description="Receba a mensagem no seu WhatsApp antes de disparar. Até 10 testes por hora; cada um conta como uma mensagem."
    >
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          send.mutate();
        }}
      >
        <div className="flex-1">
          <Field label="Seu WhatsApp" htmlFor="nc-test-to">
            <Input
              id="nc-test-to"
              inputMode="tel"
              placeholder="(11) 98888-7777"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </Field>
        </div>
        {props.templates.length > 1 && (
          <div className="sm:w-48">
            <Field label="Modelo" htmlFor="nc-test-tpl">
              <Select id="nc-test-tpl" value={which} onChange={(e) => setWhich(e.target.value)}>
                {props.templates.map((t, i) => (
                  <option key={t.id} value={t.id}>
                    {i === 0 ? 'A' : 'B'}: {t.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
        <Button
          type="submit"
          variant="secondary"
          loading={send.isPending}
          disabled={to.replace(/\D/g, '').length < 10}
        >
          Enviar teste
        </Button>
      </form>
      <div className="mt-3" aria-live="polite">
        {send.error ? <ErrorAlert error={send.error} /> : null}
        {send.data && (
          <Alert tone="ok" title="Teste enviado">
            Confira o WhatsApp {formatMaskedPhone(send.data.to)} em alguns segundos.
          </Alert>
        )}
      </div>
    </Card>
  );
}
