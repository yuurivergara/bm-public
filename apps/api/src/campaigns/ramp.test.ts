import { describe, expect, it } from 'vitest';
import { currentLimit, rampOf } from './ramp';

const base = { unique7d: 0, unique30d: 0, verificationStatus: null, worstQuality: 'GREEN' };

describe('rampa de limite', () => {
  it('lê o limite do tier', () => {
    expect(currentLimit('TIER_250', null)).toBe(250);
    expect(currentLimit('TIER_2K', null)).toBe(2000);
    expect(currentLimit('TIER_100K', null)).toBe(100_000);
    expect(currentLimit('TIER_UNLIMITED', null)).toBeNull();
    expect(currentLimit(null, 10_000)).toBe(10_000);
  });

  it('250: verificar a empresa ou 2 mil contatos em 30 dias', () => {
    const r = rampOf({ ...base, tier: 'TIER_250', limit: 250, unique30d: 500 });
    expect(r).toMatchObject({ current: 250, next: 2000, path: 'scaling', progress: 0.25 });
    expect(r.steps[0]?.done).toBe(false);
    expect(
      rampOf({ ...base, tier: 'TIER_250', limit: 250, verificationStatus: 'verified' }).progress,
    ).toBe(1);
  });

  it('a partir de 2 mil: metade do limite em 7 dias', () => {
    const r = rampOf({ ...base, tier: 'TIER_10K', limit: 10_000, unique7d: 2500 });
    expect(r).toMatchObject({
      current: 10_000,
      next: 100_000,
      path: 'automatic',
      target: 5000,
      progress: 0.5,
    });
    const top = rampOf({ ...base, tier: 'TIER_100K', limit: 100_000, unique7d: 60_000 });
    expect(top).toMatchObject({ next: null, progress: 1 });
    expect(top.steps[2]?.text).toMatch(/ilimitado/);
  });

  it('ilimitado é o fim; qualidade baixa trava', () => {
    expect(rampOf({ ...base, tier: 'TIER_UNLIMITED', limit: null }).path).toBe('max');
    expect(
      rampOf({ ...base, tier: 'TIER_2K', limit: 2000, worstQuality: 'RED' }).blockers,
    ).toHaveLength(1);
  });
});
