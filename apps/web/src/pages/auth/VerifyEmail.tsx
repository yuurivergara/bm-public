import { type FormEvent, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthShell, codeInputProps, onlyDigits } from '../../components/AuthShell';
import { Alert, Button, Field, Input } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import type { LoginState } from './Login';

const RESEND_WAIT_S = 30;

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const email = params.get('email') ?? '';
  const pending = (location.state as { notice?: string } | null)?.notice === 'pending';
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(RESEND_WAIT_S);

  useEffect(() => {
    if (wait <= 0) return;
    const id = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(id);
  }, [wait]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setInfo(undefined);
    setBusy(true);
    try {
      await api.post('/auth/verify-email', { email, code });
      const state: LoginState = { notice: 'verified', email };
      navigate('/login', { replace: true, state });
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(undefined);
    try {
      await api.post('/auth/verify-email/resend', { email });
      setInfo('Mandamos um código novo. Confira também a caixa de spam.');
      setWait(RESEND_WAIT_S);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  if (!email) {
    return (
      <AuthShell title="Confirmar e-mail">
        <Alert tone="warn">
          Abra o link pelo cadastro ou entre com seu e-mail para receber o código.
        </Alert>
        <Link to="/login" className="font-semibold underline underline-offset-4">
          Ir para o login
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Confirme seu e-mail"
      subtitle={
        <>
          Mandamos um código de 6 números para <strong className="text-fg">{email}</strong>. Ele
          vale por 15 minutos.
        </>
      }
      footer={
        <>
          E-mail errado?{' '}
          <Link to="/cadastro" className="font-semibold text-fg underline underline-offset-4">
            Voltar ao cadastro
          </Link>
        </>
      }
    >
      {pending && !error && !info ? (
        <Alert tone="warn">Falta confirmar seu e-mail para entrar. Mandamos um código novo.</Alert>
      ) : null}
      {info && <Alert tone="ok">{info}</Alert>}
      {error && <Alert tone="danger">{error}</Alert>}
      <form onSubmit={submit} className="space-y-5">
        <Field label="Código do e-mail" htmlFor="code">
          <Input
            id="code"
            autoFocus
            {...codeInputProps}
            value={code}
            onChange={(e) => setCode(onlyDigits(e.target.value))}
          />
        </Field>
        <Button
          type="submit"
          size="lg"
          className="w-full"
          loading={busy}
          disabled={code.length !== 6}
        >
          Confirmar e-mail
        </Button>
        <button
          type="button"
          className="w-full py-2 text-center text-sm text-muted enabled:hover:text-fg disabled:opacity-60"
          disabled={wait > 0}
          onClick={resend}
        >
          {wait > 0 ? `Reenviar código em ${wait} s` : 'Reenviar código'}
        </button>
      </form>
    </AuthShell>
  );
}
