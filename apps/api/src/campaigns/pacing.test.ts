import { describe, expect, it } from 'vitest';
import { inWindow, localHour, nextLocalHour, type PacingRules, pace } from './pacing';

const NONE: PacingRules = {
  batchSize: null,
  batchIntervalMinutes: null,
  dailyCap: null,
  windowStartHour: null,
  windowEndHour: null,
};
// 17/12/2026 15:30 em Brasília = 18:30 UTC
const NOW = new Date('2026-12-17T18:30:00Z');
const state = { now: NOW, sentToday: 0, sentInBatch: 0, oldestInBatch: null };

describe('ritmo do disparo', () => {
  it('hora local é a de Brasília', () => {
    expect(localHour(NOW)).toBe(15);
    expect(nextLocalHour(NOW, 9).toISOString()).toBe('2026-12-18T12:00:00.000Z');
  });

  it('janela que cruza a meia-noite', () => {
    expect(inWindow(23, 20, 2)).toBe(true);
    expect(inWindow(1, 20, 2)).toBe(true);
    expect(inWindow(2, 20, 2)).toBe(false);
    expect(inWindow(15, 9, 18)).toBe(true);
    expect(inWindow(18, 9, 18)).toBe(false);
  });

  it('sem regras: sem limite', () => {
    expect(pace(NONE, state)).toEqual({ allowance: null });
  });

  it('fora da janela espera o início dela', () => {
    const p = pace({ ...NONE, windowStartHour: 20, windowEndHour: 2 }, state);
    expect(p).toEqual({ allowance: 0, waitUntil: new Date('2026-12-17T23:00:00Z') });
  });

  it('dentro da janela não limita', () => {
    expect(pace({ ...NONE, windowStartHour: 9, windowEndHour: 18 }, state)).toEqual({
      allowance: null,
    });
  });

  it('teto diário: o que falta; esgotado espera amanhã no começo da janela', () => {
    expect(pace({ ...NONE, dailyCap: 1000 }, { ...state, sentToday: 400 })).toEqual({
      allowance: 600,
    });
    const p = pace(
      { ...NONE, dailyCap: 1000, windowStartHour: 9, windowEndHour: 18 },
      { ...state, sentToday: 1000 },
    );
    expect(p).toEqual({ allowance: 0, waitUntil: new Date('2026-12-18T12:00:00Z') });
  });

  it('ondas: lote cheio espera o mais antigo sair do intervalo', () => {
    const rules = { ...NONE, batchSize: 500, batchIntervalMinutes: 60 };
    expect(pace(rules, { ...state, sentInBatch: 120 })).toEqual({ allowance: 380 });
    const oldest = new Date('2026-12-17T18:00:00Z');
    expect(pace(rules, { ...state, sentInBatch: 500, oldestInBatch: oldest })).toEqual({
      allowance: 0,
      waitUntil: new Date('2026-12-17T19:00:00Z'),
    });
  });

  it('a regra mais restritiva vence', () => {
    const p = pace(
      { ...NONE, batchSize: 500, batchIntervalMinutes: 60, dailyCap: 1000 },
      { ...state, sentInBatch: 100, sentToday: 900 },
    );
    expect(p).toEqual({ allowance: 100 });
  });
});
