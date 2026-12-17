import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthShell, codeInputProps, onlyDigits } from '../../components/AuthShell';
import { QrCode } from '../../components/QrCode';
import { Alert, Button, Field, Input, Loading } from '../../components/ui';
import { ApiError, api, errorMessage } from '../../lib/api';
import { consumeExpiredFlag, ME_KEY, useAuth } from '../../lib/auth';
import type { LoginResponse } from '../../lib/types';

type Step = { kind: 'password' } | { kind: 'code'; challenge: string; otpauthUri?: string };

export interface LoginState {
  from?: string;
  notice?: 'verified' | 'reset';
  email?: string;
}

const NOTICES = {
  verified: 'E-mail confirmado. Entre para configurar o autenticador.',
  reset: 'Senha trocada. Entre com a senha nova.',
};

export function LoginPage() {
  const { me, loading } = useAuth();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state as LoginState | null) ?? {};
  const from = state.from && state.from !== '/login' ? state.from : '/';
  const [expired] = useState(consumeExpiredFlag);
  const [step, setStep] = useState<Step>({ kind: 'password' });
  const [email, setEmail] = useState(state.email ?? '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  if (loading) return <Loading />;
  if (me && !busy) return <Navigate to={from} replace />;

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      const r = await api.post<LoginResponse>('/auth/login', { email, password });
      setPassword('');
      setCode('');
      setStep({ kind: 'code', challenge: r.challengeToken, otpauthUri: r.otpauthUri });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'email_not_verified') {
        // manda um código novo e leva para a confirmação
        await api.post('/auth/verify-email/resend', { email }).catch(() => undefined);
        navigate(`/verificar-email?email=${encodeURIComponent(email)}`, {
          state: { notice: 'pending' },
        });
        return;
      }
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    if (step.kind !== 'code') return;
    setError(undefined);
    setBusy(true);
    try {
      await api.post('/auth/totp', { challengeToken: step.challenge, code });
      await qc.refetchQueries({ queryKey: ME_KEY });
      navigate(from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'challenge_invalid') {
        setStep({ kind: 'password' });
        setError('O tempo para digitar o código acabou. Entre com a senha de novo.');
      } else {
        setError(errorMessage(err));
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  if (step.kind === 'code') {
    const enrolling = Boolean(step.otpauthUri);
    return (
      <AuthShell
        title={enrolling ? 'Proteja sua conta' : 'Código do autenticador'}
        subtitle={
          enrolling
            ? 'No primeiro acesso, ligue a verificação em duas etapas. Leva um minuto.'
            : 'Abra o app autenticador no celular e digite o código de 6 números.'
        }
      >
        {error && <Alert tone="danger">{error}</Alert>}
        <form onSubmit={submitCode} className="space-y-5">
          {step.otpauthUri ? (
            <div className="space-y-4">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
                <li>
                  Abra o <strong className="text-fg">Google Authenticator</strong> ou o{' '}
                  <strong className="text-fg">Authy</strong> no celular.
                </li>
                <li>Toque em adicionar e escaneie o QR code abaixo.</li>
                <li>Digite o código de 6 números que aparecer no app.</li>
              </ol>
              <QrCode uri={step.otpauthUri} />
            </div>
          ) : null}
          <Field label="Código de 6 números" htmlFor="code">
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
            Entrar
          </Button>
          <button
            type="button"
            className="w-full py-2 text-center text-sm text-muted hover:text-fg"
            onClick={() => {
              setStep({ kind: 'password' });
              setError(undefined);
            }}
          >
            Voltar
          </button>
        </form>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Entrar na Vendra"
      footer={
        <>
          Ainda não tem conta?{' '}
          <Link to="/cadastro" className="font-semibold text-fg underline underline-offset-4">
            Criar conta
          </Link>
        </>
      }
    >
      {state.notice && !error ? <Alert tone="ok">{NOTICES[state.notice]}</Alert> : null}
      {expired && !error && !state.notice ? (
        <Alert tone="warn">Sua sessão expirou. Entre novamente para continuar.</Alert>
      ) : null}
      {error && <Alert tone="danger">{error}</Alert>}
      <form onSubmit={submitPassword} className="space-y-5">
        <Field label="E-mail" htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="username"
            required
            className="h-11"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Senha" htmlFor="password">
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            className="h-11"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <div className="flex justify-end">
          <Link
            to={`/esqueci-senha${email ? `?email=${encodeURIComponent(email)}` : ''}`}
            className="text-sm text-muted underline-offset-4 hover:text-fg hover:underline"
          >
            Esqueci minha senha
          </Link>
        </div>
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Continuar
        </Button>
      </form>
    </AuthShell>
  );
}
