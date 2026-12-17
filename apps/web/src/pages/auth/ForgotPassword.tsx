import { type FormEvent, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AuthShell } from '../../components/AuthShell';
import { Alert, Button, Field, Input } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';

export function ForgotPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await api.post('/auth/password/forgot', { email });
      navigate(`/redefinir-senha?email=${encodeURIComponent(email.trim().toLowerCase())}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Trocar a senha"
      subtitle="Digite o e-mail da sua conta. Se ele estiver cadastrado, mandamos um código para criar uma senha nova."
      footer={
        <Link to="/login" className="font-semibold text-fg underline underline-offset-4">
          Voltar para o login
        </Link>
      }
    >
      {error && <Alert tone="danger">{error}</Alert>}
      <form onSubmit={submit} className="space-y-5">
        <Field label="E-mail" htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            className="h-11"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Button type="submit" size="lg" className="w-full" loading={busy}>
          Enviar código
        </Button>
      </form>
    </AuthShell>
  );
}
