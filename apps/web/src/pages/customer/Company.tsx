import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  ErrorAlert,
  Field,
  Input,
  Loading,
  PageHeader,
  Select,
  Textarea,
} from '../../components/ui';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import { ME_KEY, useAuth } from '../../lib/auth';
import { formatDateTime } from '../../lib/format';
import { APPROVAL_LABELS } from '../../lib/labels';
import { customerKeys, tenantPath, useProfile } from '../../lib/queries';
import type { CompanyProfile, MonthlyVolume } from '../../lib/types';

const VOLUMES: { value: MonthlyVolume; label: string }[] = [
  { value: 'ate-10k', label: 'Até 10 mil mensagens por mês' },
  { value: '10k-100k', label: 'De 10 mil a 100 mil por mês' },
  { value: '100k-1m', label: 'De 100 mil a 1 milhão por mês' },
  { value: 'acima-1m', label: 'Mais de 1 milhão por mês' },
];

interface Form {
  legalName: string;
  cnpj: string;
  website: string;
  segment: string;
  contactsOrigin: string;
  monthlyVolume: MonthlyVolume | '';
  contactPhone: string;
}

const fromProfile = (p: CompanyProfile): Form => ({
  legalName: p.legalName ?? '',
  cnpj: p.cnpj ?? '',
  website: p.website ?? '',
  segment: p.segment ?? '',
  contactsOrigin: p.contactsOrigin ?? '',
  monthlyVolume: p.monthlyVolume ?? '',
  contactPhone: p.contactPhone ?? '',
});

/** Dados da empresa para a análise antes do primeiro disparo (D-20). */
export function CompanyPage() {
  const { tenant, can } = useAuth();
  const tenantId = tenant?.tenantId ?? '';
  const qc = useQueryClient();
  const profile = useProfile(tenantId);
  const [form, setForm] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (profile.data && !form) setForm(fromProfile(profile.data));
  }, [profile.data, form]);

  const save = useMutation({
    mutationFn: (f: Form) =>
      api.put<CompanyProfile>(`${tenantPath(tenantId)}/profile`, {
        ...f,
        website: f.website || null,
        contactPhone: f.contactPhone || null,
      }),
    onSuccess: async (p) => {
      qc.setQueryData(customerKeys.profile(tenantId), p);
      setForm(fromProfile(p));
      setSaved(true);
      // o status da análise aparece na casca (vem do /auth/me)
      await qc.invalidateQueries({ queryKey: ME_KEY });
    },
  });

  if (profile.isPending || !form) return <Loading />;
  if (profile.error) return <ErrorAlert error={profile.error} retry={() => profile.refetch()} />;
  const p = profile.data;
  const approval = APPROVAL_LABELS[p.approvalStatus];
  const errs = fieldErrors(save.error);
  const editable = can('company.write');
  const set = (k: keyof Form) => (e: { target: { value: string } }) => {
    setSaved(false);
    setForm((f) => (f ? { ...f, [k]: e.target.value } : f));
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    if (form) save.mutate(form);
  }

  return (
    <>
      <PageHeader
        title="Empresa"
        description="Estes dados são conferidos pela equipe da Vendra antes do primeiro disparo."
        actions={<Badge tone={approval.tone}>{approval.text}</Badge>}
      />
      <div className="max-w-3xl space-y-6">
        {p.approvalStatus === 'rejected' && p.approvalNote ? (
          <Alert tone="danger" title="O que precisa de ajuste">
            {p.approvalNote}
          </Alert>
        ) : null}
        {p.approvalStatus === 'submitted' ? (
          <Alert tone="warn" title="Em análise">
            Recebemos seus dados{p.submittedAt ? ` em ${formatDateTime(p.submittedAt)}` : ''}.
            Enquanto isso, você já pode conectar o WhatsApp, criar modelos e importar contatos.
          </Alert>
        ) : null}
        {p.approvalStatus === 'approved' ? (
          <Alert tone="ok" title="Empresa aprovada">
            Disparos liberados. Mudar estes dados não tira a aprovação.
          </Alert>
        ) : null}
        {saved && !save.isPending ? (
          <Alert tone="ok">
            {p.approvalStatus === 'submitted' ? 'Dados enviados para análise.' : 'Dados salvos.'}
          </Alert>
        ) : null}
        {save.error && !Object.keys(errs).length ? (
          <Alert tone="danger">{errorMessage(save.error)}</Alert>
        ) : null}

        <form
          onSubmit={submit}
          className="space-y-5 rounded-2xl border border-line bg-surface p-4 sm:p-6"
        >
          <fieldset disabled={!editable || save.isPending} className="grid gap-5 sm:grid-cols-2">
            <Field label="Razão social" htmlFor="legalName" error={errs.legalName}>
              <Input
                id="legalName"
                required
                className="h-11"
                value={form.legalName}
                onChange={set('legalName')}
              />
            </Field>
            <Field label="CNPJ" htmlFor="cnpj" error={errs.cnpj}>
              <Input
                id="cnpj"
                required
                inputMode="text"
                className="h-11"
                value={form.cnpj}
                onChange={set('cnpj')}
                placeholder="00.000.000/0000-00"
              />
            </Field>
            <Field label="Site ou página de vendas" htmlFor="website" error={errs.website} optional>
              <Input
                id="website"
                className="h-11"
                value={form.website}
                onChange={set('website')}
                placeholder="suaempresa.com.br"
              />
            </Field>
            <Field
              label="Segmento"
              htmlFor="segment"
              error={errs.segment}
              hint="Ex.: curso online, moda, suplementos."
            >
              <Input
                id="segment"
                required
                className="h-11"
                value={form.segment}
                onChange={set('segment')}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field
                label="De onde vêm seus contatos?"
                htmlFor="contactsOrigin"
                error={errs.contactsOrigin}
                hint="Conte como as pessoas aceitaram receber mensagens: checkout, formulário, cadastro na loja…"
              >
                <Textarea
                  id="contactsOrigin"
                  required
                  rows={4}
                  value={form.contactsOrigin}
                  onChange={set('contactsOrigin')}
                />
              </Field>
            </div>
            <Field label="Volume esperado" htmlFor="monthlyVolume" error={errs.monthlyVolume}>
              <Select
                id="monthlyVolume"
                required
                className="h-11"
                value={form.monthlyVolume}
                onChange={set('monthlyVolume')}
              >
                <option value="" disabled>
                  Escolha
                </option>
                {VOLUMES.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Telefone para contato"
              htmlFor="contactPhone"
              error={errs.contactPhone}
              optional
            >
              <Input
                id="contactPhone"
                type="tel"
                className="h-11"
                value={form.contactPhone}
                onChange={set('contactPhone')}
              />
            </Field>
          </fieldset>
          {editable ? (
            <div className="flex justify-end border-t border-line pt-5">
              <Button type="submit" size="lg" loading={save.isPending} className="w-full sm:w-auto">
                {p.approvalStatus === 'draft' || p.approvalStatus === 'rejected'
                  ? 'Enviar para análise'
                  : 'Salvar dados'}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted">
              Só o dono ou um administrador da conta altera estes dados.
            </p>
          )}
        </form>
      </div>
    </>
  );
}
