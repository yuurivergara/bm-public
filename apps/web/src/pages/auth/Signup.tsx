import { type FormEvent, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AuthShell } from '../../components/AuthShell';
import { Alert, Button, Checkbox, Field, Input, Loading } from '../../components/ui';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import { useAuth } from '../../lib/auth';

export const PASSWORD_MIN = 12;

export function SignupPage() {
  const { me, loading } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', companyName: '', email: '', password: '' });
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string>();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  if (loading) return <Loading />;
  if (me) return <Navigate to="/" replace />;

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setFields({});
    if (form.password.length < PASSWORD_MIN) {
      setFields({ password: `Use pelo menos ${PASSWORD_MIN} caracteres.` });
      return;
    }
    if (!accepted) {
      setError('Para criar a conta, aceite os termos de uso e a política de privacidade.');
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/signup', form);
      navigate(`/verificar-email?email=${encodeURIComponent(form.email.trim().toLowerCase())}`);
    } catch (err) {
      setFields(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Criar sua conta"
      subtitle="Leva dois minutos. Depois você conecta o WhatsApp da sua empresa pelo Facebook."
      footer={
        <>
          Já tem conta?{' '}
          <Link to="/login" className="font-semibold text-fg underline underline-offset-4">
            Entrar
          </Link>
        </>
      }
    >
      {error && <Alert tone="danger">{error}</Alert>}
      <form onSubmit={submit} className="space-y-5" noValidate>
        <Field label="Seu nome" htmlFor="name" error={fields.name}>
          <Input
            id="name"
            autoComplete="name"
            required
            className="h-11"
            value={form.name}
            onChange={set('name')}
          />
        </Field>
        <Field
          label="Nome da empresa"
          htmlFor="companyName"
          error={fields.companyName}
          hint="Como seus clientes conhecem a marca."
        >
          <Input
            id="companyName"
            autoComplete="organization"
            required
            className="h-11"
            value={form.companyName}
            onChange={set('companyName')}
          />
        </Field>
        <Field label="E-mail" htmlFor="email" error={fields.email}>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            className="h-11"
            value={form.email}
            onChange={set('email')}
          />
        </Field>
        <Field
          label="Senha"
          htmlFor="password"
          error={fields.password}
          hint={`Pelo menos ${PASSWORD_MIN} caracteres. Uma frase curta funciona bem.`}
        >
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            className="h-11"
            value={form.password}
            onChange={set('password')}
          />
        </Field>
        <Checkbox
          checked={accepted}
          onChange={setAccepted}
          label={
            <>
              Li e aceito os{' '}
              <a
                href="/termos"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-4"
              >
                termos de uso
              </a>{' '}
              e a{' '}
              <a
                href="/privacidade"
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-4"
              >
                política de privacidade
              </a>
              .
            </>
          }
        />
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Criar conta
        </Button>
      </form>
    </AuthShell>
  );
}
