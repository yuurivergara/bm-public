import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthShell, codeInputProps, onlyDigits } from '../../components/AuthShell';
import { Alert, Button, Field, Input } from '../../components/ui';
import { api, errorMessage, fieldErrors } from '../../lib/api';
import type { LoginState } from './Login';
import { PASSWORD_MIN } from './Signup';

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const email = params.get('email') ?? '';
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string>();
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setFields({});
    if (password.length < PASSWORD_MIN) {
      setFields({ password: `Use pelo menos ${PASSWORD_MIN} caracteres.` });
      return;
    }
    if (password !== confirm) {
      setFields({ confirm: 'As duas senhas não são iguais.' });
      return;
    }
    setBusy(true);
    try {
      await api.post('/auth/password/reset', { email, code, password });
      const state: LoginState = { notice: 'reset', email };
      navigate('/login', { replace: true, state });
    } catch (err) {
      setFields(fieldErrors(err));
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Criar senha nova"
      subtitle={
        email ? (
          <>
            Se <strong className="text-fg">{email}</strong> tem conta, chegou um código de 6
            números. Ele vale por 15 minutos.
          </>
        ) : (
          'Digite o código que chegou no seu e-mail.'
        )
      }
      footer={
        <Link to="/esqueci-senha" className="font-semibold text-fg underline underline-offset-4">
          Pedir outro código
        </Link>
      }
    >
      {error && <Alert tone="danger">{error}</Alert>}
      <form onSubmit={submit} className="space-y-5" noValidate>
        <Field label="Código do e-mail" htmlFor="code" error={fields.code}>
          <Input
            id="code"
            autoFocus
            {...codeInputProps}
            value={code}
            onChange={(e) => setCode(onlyDigits(e.target.value))}
          />
        </Field>
        <Field
          label="Senha nova"
          htmlFor="password"
          error={fields.password}
          hint={`Pelo menos ${PASSWORD_MIN} caracteres.`}
        >
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            required
            className="h-11"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Field label="Repita a senha nova" htmlFor="confirm" error={fields.confirm}>
          <Input
            id="confirm"
            type="password"
            autoComplete="new-password"
            required
            className="h-11"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>
        <Button
          type="submit"
          size="lg"
          className="w-full"
          loading={busy}
          disabled={code.length !== 6 || !email}
        >
          Trocar senha
        </Button>
        <p className="text-sm text-muted">
          Ao trocar a senha, todas as sessões abertas são encerradas.
        </p>
      </form>
    </AuthShell>
  );
}
