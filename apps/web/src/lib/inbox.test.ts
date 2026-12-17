import { describe, expect, it } from 'vitest';
import { expandShortcut, formatBytes, matchShortcuts, statusInfo, windowState } from './inbox';

const replies = [
  { id: '1', shortcut: 'pix', body: 'Nossa chave Pix é loja@pix', updatedAt: '' },
  { id: '2', shortcut: 'prazo', body: 'Entregamos em 3 dias úteis', updatedAt: '' },
  { id: '3', shortcut: 'horario', body: 'Atendemos das 9h às 18h', updatedAt: '' },
];

describe('janela de atendimento', () => {
  const now = new Date('2026-12-17T12:00:00-03:00');
  const TZ = 'America/Sao_Paulo';
  it('aberta mostra até que horas dá para responder', () => {
    const s = windowState('2026-12-17T14:32:00-03:00', now, TZ);
    expect(s.open).toBe(true);
    expect(s.label).toBe('Janela aberta: responde até 14:32');
  });
  it('aberta até amanhã diz o dia', () => {
    expect(windowState('2026-12-18T09:05:00-03:00', now, TZ).label).toBe(
      'Janela aberta: responde até amanhã, 09:05',
    );
  });
  it('fechada ou sem mensagem do contato pede modelo', () => {
    expect(windowState('2026-12-17T11:00:00-03:00', now, TZ)).toEqual({
      open: false,
      label: 'Janela fechada: envie um modelo',
    });
    expect(windowState(null, now).open).toBe(false);
  });
});

describe('respostas rápidas', () => {
  it('"/" sugere pelo começo do atalho', () => {
    expect(matchShortcuts('/p', replies).map((r) => r.shortcut)).toEqual(['pix', 'prazo']);
    expect(matchShortcuts('/', replies)).toHaveLength(3);
    expect(matchShortcuts('oi /p', replies)).toEqual([]);
    expect(matchShortcuts('/pix e mais', replies)).toEqual([]);
  });
  it('texto que é só o atalho vira o corpo', () => {
    expect(expandShortcut('/pix', replies)).toBe('Nossa chave Pix é loja@pix');
    expect(expandShortcut('/PIX ', replies)).toBe('Nossa chave Pix é loja@pix');
    expect(expandShortcut('/nada', replies)).toBe('/nada');
    expect(expandShortcut('olá', replies)).toBe('olá');
  });
});

describe('status e tamanho', () => {
  it('status de envio em palavras', () => {
    expect(statusInfo('read').label).toBe('Lida');
    expect(statusInfo('delivered').label).toBe('Entregue');
    expect(statusInfo('sending').label).toBe('Enviando');
    expect(statusInfo('failed').tone).toBe('danger');
    expect(statusInfo('uncertain')).toMatchObject({ label: 'Sem confirmação', tone: 'warn' });
  });
  it('tamanho legível', () => {
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5,0 MB');
  });
});
