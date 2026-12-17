import { describe, expect, it } from 'vitest';
import { allowedActions } from './campaigns';
import { type Pace, paceErrors, paceSummary } from './pace';

const base: Pace = {
  when: 'now',
  scheduledAt: '',
  waves: false,
  batchSize: '500',
  batchInterval: '30',
  dailyCap: '',
  window: false,
  windowStart: 9,
  windowEnd: 20,
};

describe('ritmo do disparo', () => {
  it('padrão é válido e começa agora', () => {
    expect(paceErrors(base)).toEqual({});
    expect(paceSummary(base)).toBe('Começa agora, a qualquer hora');
  });

  it('agendamento precisa ser no futuro', () => {
    const now = new Date('2026-12-17T12:00:00').getTime();
    expect(
      paceErrors({ ...base, when: 'schedule', scheduledAt: '' }, now).scheduledAt,
    ).toBeTruthy();
    expect(
      paceErrors({ ...base, when: 'schedule', scheduledAt: '2026-12-17T11:00' }, now).scheduledAt,
    ).toMatch(/futuro/);
    expect(paceErrors({ ...base, when: 'schedule', scheduledAt: '2026-12-18T09:00' }, now)).toEqual(
      {},
    );
  });

  it('ondas, máximo diário e janela', () => {
    const e = paceErrors({
      ...base,
      waves: true,
      batchSize: '0',
      batchInterval: '99999',
      dailyCap: 'x',
      window: true,
      windowStart: 0,
      windowEnd: 24,
    });
    expect(Object.keys(e).sort()).toEqual(['batchInterval', 'batchSize', 'dailyCap', 'window']);
    expect(paceSummary({ ...base, waves: true, dailyCap: '1000', window: true })).toBe(
      'Começa agora, ondas de 500 a cada 30 minutos, até 1.000 por dia, só entre 09:00 e 20:00',
    );
  });
});

describe('ações do disparo', () => {
  it('por status', () => {
    expect(allowedActions('scheduled')).toEqual(['pause', 'cancel']);
    expect(allowedActions('running')).toEqual(['pause', 'finish', 'cancel']);
    expect(allowedActions('paused', 2)).toContain('retry-uncertain');
    expect(allowedActions('completed')).toEqual([]);
    expect(allowedActions('completed', 1)).toEqual(['retry-uncertain']);
  });
});
