import { describe, expect, it } from 'vitest';
import { allocate } from './allocate';

describe('divisão da audiência entre números', () => {
  it('partes iguais, a sobra vai para os primeiros', () => {
    expect(allocate(10, [null, null, null])).toEqual([4, 3, 3]);
    expect(allocate(1, [null])).toEqual([1]);
  });
  it('teto menor que a parte: o resto vai para os outros', () => {
    expect(allocate(1000, [100, null, null])).toEqual([100, 450, 450]);
    expect(allocate(1000, [100, 300, null])).toEqual([100, 300, 600]);
  });
  it('todos com teto: cobre ou devolve null', () => {
    expect(allocate(500, [300, 300])).toEqual([250, 250]);
    expect(allocate(500, [100, 300])).toBeNull();
    expect(allocate(400, [100, 300])).toEqual([100, 300]);
  });
  it('total zero', () => {
    expect(allocate(0, [null, 5])).toEqual([0, 0]);
  });
});
