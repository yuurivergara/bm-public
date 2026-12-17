import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Loading } from './ui';

/** Chave do autenticador para digitar à mão (quando a câmera não lê o QR). */
function secretFromUri(uri: string): string | null {
  try {
    const s = new URL(uri).searchParams.get('secret');
    return s ? (s.match(/.{1,4}/g)?.join(' ') ?? s) : null;
  } catch {
    return null;
  }
}

export function QrCode({ uri }: { uri: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(uri, { margin: 1, width: 220, errorCorrectionLevel: 'M' })
      .then((url) => alive && setSrc(url))
      .catch(() => alive && setSrc(undefined));
    return () => {
      alive = false;
    };
  }, [uri]);
  const secret = secretFromUri(uri);
  return (
    <div className="space-y-3">
      <div className="flex justify-center rounded-xl border border-line bg-white p-3">
        {src ? (
          <img src={src} alt="QR code para o app autenticador" width={220} height={220} />
        ) : (
          <div className="flex size-[220px] items-center justify-center">
            <Loading text="Gerando QR code…" />
          </div>
        )}
      </div>
      {secret && (
        <details className="text-sm text-muted">
          <summary className="cursor-pointer">Não consegue escanear? Digite a chave</summary>
          <p className="mt-2 rounded-lg bg-subtle px-3 py-2 font-mono text-xs tracking-wider text-fg">
            {secret}
          </p>
        </details>
      )}
    </div>
  );
}
