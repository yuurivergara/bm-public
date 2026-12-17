import { describe, expect, it } from 'vitest';
import { MetaClient } from './client';
import { MetaApiError } from './errors';

const TOKEN = 'EAAG-token-do-cliente-5678';

type Call = { url: URL; init: RequestInit };

function setup(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const call = { url: new URL(String(input)), init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
  const client = new MetaClient({
    baseUrl: 'https://graph.example.test',
    graphVersion: 'v99.0',
    appSecret: 'segredo',
    fetch: fetchFn,
  });
  return { api: client.withToken(TOKEN), calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
const sent = () => json(200, { messages: [{ id: 'wamid.X' }], contacts: [{ wa_id: '5511' }] });
const bodyOf = (c?: Call) => JSON.parse(String(c?.init.body));

describe('mensagens de atendimento (docs/10 §15)', () => {
  it('texto: corpo exato e resposta a uma mensagem com context.message_id', async () => {
    const { api, calls } = setup(sent);
    const r = await api.sendMessage('PN1', {
      to: '5511999990000',
      type: 'text',
      text: 'Oi!',
      replyTo: 'wamid.IN',
    });
    expect(r.wamid).toBe('wamid.X');
    expect(calls[0]?.url.pathname).toBe('/v99.0/PN1/messages');
    expect(bodyOf(calls[0])).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '5511999990000',
      type: 'text',
      text: { body: 'Oi!', preview_url: false },
      context: { message_id: 'wamid.IN' },
    });
  });

  it('sem telefone: envia ao BSUID em recipient', async () => {
    const { api, calls } = setup(sent);
    await api.sendMessage('PN1', { recipient: 'BR.123', type: 'text', text: 'Oi' });
    const b = bodyOf(calls[0]);
    expect(b.recipient).toBe('BR.123');
    expect(b.to).toBeUndefined();
  });

  it('exige exatamente um destino (to ou recipient)', async () => {
    const { api } = setup(sent);
    await expect(api.sendMessage('PN1', { type: 'text', text: 'x' })).rejects.toThrow(/destino/);
    await expect(
      api.sendMessage('PN1', { to: '55', recipient: 'BR.1', type: 'text', text: 'x' }),
    ).rejects.toThrow(/destino/);
  });

  it('documento leva id, legenda e filename; áudio só o id', async () => {
    const { api, calls } = setup(sent);
    await api.sendMessage('PN1', {
      to: '55',
      type: 'document',
      mediaId: 'M1',
      caption: 'Boleto',
      filename: 'boleto.pdf',
    });
    await api.sendMessage('PN1', { to: '55', type: 'audio', mediaId: 'M2' });
    expect(bodyOf(calls[0]).document).toEqual({
      id: 'M1',
      caption: 'Boleto',
      filename: 'boleto.pdf',
    });
    expect(bodyOf(calls[1]).audio).toEqual({ id: 'M2' });
  });

  it('marcar como lido', async () => {
    const { api, calls } = setup(() => json(200, { success: true }));
    await api.markRead('PN1', 'wamid.IN');
    expect(bodyOf(calls[0])).toEqual({
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: 'wamid.IN',
    });
  });

  it('upload de mídia em multipart', async () => {
    const { api, calls } = setup(() => json(200, { id: 'MEDIA1' }));
    const r = await api.uploadMedia('PN1', {
      data: Buffer.from('abc'),
      mime: 'image/png',
      filename: 'a.png',
    });
    expect(r.id).toBe('MEDIA1');
    expect(calls[0]?.url.pathname).toBe('/v99.0/PN1/media');
    const form = calls[0]?.init.body as FormData;
    expect(form.get('messaging_product')).toBe('whatsapp');
    expect(form.get('type')).toBe('image/png');
    expect(await (form.get('file') as Blob).text()).toBe('abc');
  });

  it('getMedia devolve url, tipo, sha256 e tamanho', async () => {
    const { api } = setup(() =>
      json(200, {
        messaging_product: 'whatsapp',
        url: 'https://lookaside.test/m',
        mime_type: 'image/jpeg',
        sha256: 'abc',
        file_size: '12',
        id: 'M1',
      }),
    );
    expect(await api.getMedia('M1')).toEqual({
      url: 'https://lookaside.test/m',
      mimeType: 'image/jpeg',
      sha256: 'abc',
      fileSize: 12,
    });
  });

  it('downloadMedia manda Bearer, sem appsecret_proof, e lança em 404', async () => {
    const { api, calls } = setup((c) =>
      c.url.pathname === '/ok' ? new Response('BIN') : new Response('', { status: 404 }),
    );
    const data = await api.downloadMedia('https://lookaside.test/ok', 1000);
    expect(data.toString()).toBe('BIN');
    expect(new Headers(calls[0]?.init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]?.url.searchParams.has('appsecret_proof')).toBe(false);
    await expect(api.downloadMedia('https://lookaside.test/sumiu', 1000)).rejects.toBeInstanceOf(
      MetaApiError,
    );
  });

  it('downloadMedia recusa arquivo acima do limite', async () => {
    const { api } = setup(() => new Response('0123456789'));
    await expect(api.downloadMedia('https://lookaside.test/g', 5)).rejects.toThrow(/limite/);
  });
});
