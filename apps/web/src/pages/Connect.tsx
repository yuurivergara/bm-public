import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Alert, Button, Loading } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import type { ConnectInfo, ConnectResult } from '../lib/types';

/**
 * Página pública do Embedded Signup (/connect/:token), aberta pelo cliente final. Carrega o SDK do
 * Facebook, abre o fluxo da Meta (FB.login com config_id) e manda à API o código + os IDs do evento
 * de sessão. Implementação oficial: docs/10-meta-referencia.md §13.
 */

interface FinishData {
  business_id?: string;
  waba_id?: string;
  /** v5: substitui waba_id */
  messaging_account_ids?: string[];
  phone_number_id?: string;
}

interface SessionMessage {
  type?: string;
  event?: string;
  data?: FinishData & {
    current_step?: string;
    error_message?: string;
    error_code?: number;
    session_id?: string;
  };
}

interface FbLoginResponse {
  authResponse?: { code?: string } | null;
  status?: string;
}

interface FacebookSdk {
  init(opts: Record<string, unknown>): void;
  login(cb: (res: FbLoginResponse) => void, opts: Record<string, unknown>): void;
}

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

/** Carrega o SDK JS do Facebook uma única vez. */
function loadSdk(appId: string, version: string): Promise<FacebookSdk> {
  if (window.FB) return Promise.resolve(window.FB);
  return new Promise((resolve, reject) => {
    window.fbAsyncInit = () => {
      if (!window.FB) return reject(new Error('SDK do Facebook não carregou'));
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: true, version });
      resolve(window.FB);
    };
    const s = document.createElement('script');
    s.src = 'https://connect.facebook.net/pt_BR/sdk.js';
    s.async = true;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    s.onerror = () =>
      reject(
        new Error('Não foi possível carregar o Facebook. Desative bloqueadores e recarregue.'),
      );
    document.body.appendChild(s);
  });
}

type Stage =
  | { kind: 'loading' }
  | { kind: 'invalid'; message: string }
  | { kind: 'ready' }
  | { kind: 'working' }
  | { kind: 'cancelled' }
  | { kind: 'error'; message: string }
  | { kind: 'done'; result: ConnectResult };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function ConnectPage() {
  const { token = '' } = useParams();
  const path = `/connect/${encodeURIComponent(token)}`;
  const [info, setInfo] = useState<ConnectInfo | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'loading' });
  const sdk = useRef<FacebookSdk | null>(null);
  const finish = useRef<FinishData | null>(null);

  useEffect(() => {
    let alive = true;
    api
      .get<ConnectInfo>(path)
      .then(async (i) => {
        if (!alive) return;
        setInfo(i);
        sdk.current = await loadSdk(i.appId, i.graphVersion);
        if (alive) setStage({ kind: 'ready' });
      })
      .catch((err) => alive && setStage({ kind: 'invalid', message: errorMessage(err) }));
    return () => {
      alive = false;
    };
  }, [path]);

  // Evento de sessão do Embedded Signup: IDs escolhidos (FINISH) ou onde o cliente parou.
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (!event.origin.endsWith('facebook.com')) return;
      let msg: SessionMessage;
      try {
        msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }
      if (msg?.type !== 'WA_EMBEDDED_SIGNUP' || !msg.event) return;
      const d = msg.data ?? {};
      if (msg.event.startsWith('FINISH')) {
        finish.current = d;
      } else if (msg.event === 'CANCEL' || msg.event === 'ERROR') {
        api
          .post(`${path}/events`, {
            event: msg.event,
            currentStep: d.current_step,
            errorCode: typeof d.error_code === 'number' ? d.error_code : undefined,
            errorMessage: d.error_message,
            sessionId: d.session_id,
          })
          .catch(() => undefined);
      }
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [path]);

  const complete = useCallback(
    async (code: string) => {
      setStage({ kind: 'working' });
      // O evento FINISH pode chegar logo depois do callback do login.
      for (let i = 0; i < 20 && !finish.current; i++) await wait(150);
      const d = finish.current ?? {};
      try {
        const result = await api.post<ConnectResult>(`${path}/complete`, {
          code,
          businessId: d.business_id,
          wabaId: d.waba_id ?? d.messaging_account_ids?.[0],
          phoneNumberId: d.phone_number_id,
        });
        setStage({ kind: 'done', result });
      } catch (err) {
        setStage({ kind: 'error', message: errorMessage(err) });
      }
    },
    [path],
  );

  function start() {
    if (!sdk.current || !info) return;
    finish.current = null;
    sdk.current.login(
      (res) => {
        const code = res.authResponse?.code;
        if (code) void complete(code);
        else setStage({ kind: 'cancelled' });
      },
      {
        config_id: info.configId,
        response_type: 'code',
        override_default_response_type: true,
        extras: { setup: {} },
      },
    );
  }

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-4 py-10">
      <main className="w-full max-w-lg space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-xs sm:p-8">
        <header className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted">
            Conexão do WhatsApp
          </p>
          <h1 className="text-xl font-semibold text-fg">
            {info ? `Conectar o WhatsApp de ${info.tenantName}` : 'Conectar o WhatsApp'}
          </h1>
        </header>

        {stage.kind === 'loading' && <Loading text="Preparando…" />}

        {stage.kind === 'invalid' && (
          <Alert tone="danger" title="Este link não pode ser usado">
            {stage.message}. Peça um novo link a quem enviou este.
          </Alert>
        )}

        {(stage.kind === 'ready' || stage.kind === 'cancelled' || stage.kind === 'error') && (
          <>
            <ol className="list-decimal space-y-2 pl-5 text-sm text-fg/90">
              <li>Clique no botão abaixo e entre com o seu Facebook.</li>
              <li>Escolha a sua empresa (ou crie uma) e a conta do WhatsApp Business.</li>
              <li>
                Informe o número que vai enviar as mensagens e confirme com o código que chega por
                SMS ou ligação.
              </li>
              <li>Revise as permissões e conclua. Não feche esta página até o final.</li>
            </ol>
            <p className="text-xs text-muted">
              Você faz tudo na tela oficial da Meta. Nunca pedimos sua senha do Facebook. A conta e
              o número continuam sendo seus.
            </p>
            {stage.kind === 'cancelled' && (
              <Alert tone="warn">A conexão não foi concluída. Você pode tentar de novo.</Alert>
            )}
            {stage.kind === 'error' && (
              <Alert tone="danger" title="Não deu certo">
                {stage.message}
              </Alert>
            )}
            <Button size="lg" className="w-full" onClick={start}>
              Conectar com o Facebook
            </Button>
          </>
        )}

        {stage.kind === 'working' && (
          <Loading text="Conectando sua conta… não feche esta página." />
        )}

        {stage.kind === 'done' && (
          <Alert tone="ok" title="Tudo certo! Seu WhatsApp foi conectado.">
            {stage.result.number.registered ? (
              <p>O número já está ativo para envio.</p>
            ) : (
              <p>A equipe vai concluir a ativação do número e te avisa.</p>
            )}
            <p className="mt-2">
              Último passo: cadastre uma forma de pagamento da conta do WhatsApp no{' '}
              <a
                className="underline"
                href="https://business.facebook.com/wa/manage/home/"
                target="_blank"
                rel="noreferrer"
              >
                WhatsApp Manager
              </a>
              . As mensagens são cobradas pela Meta direto na sua conta.
            </p>
          </Alert>
        )}
      </main>
    </div>
  );
}
