import { describe, expect, it } from 'vitest';
import { can, canMember } from './rbac';

describe('caixa de entrada (F2)', () => {
  it('leitura para todos os papéis', () => {
    for (const r of ['owner', 'operator', 'viewer'] as const)
      expect(can(r, 'inbox.read')).toBe(true);
    for (const m of ['owner', 'admin', 'agent', 'viewer'] as const) {
      expect(canMember(m, 'inbox.read')).toBe(true);
    }
  });

  it('atendente responde, mas não dispara nem gerencia a caixa', () => {
    expect(canMember('agent', 'inbox.reply')).toBe(true);
    expect(canMember('agent', 'inbox.manage')).toBe(false);
    expect(canMember('agent', 'campaigns.write')).toBe(false);
    expect(canMember('agent', 'contacts.read')).toBe(true);
  });

  it('leitor não responde; admin e dono gerenciam', () => {
    expect(canMember('viewer', 'inbox.reply')).toBe(false);
    expect(can('viewer', 'inbox.reply')).toBe(false);
    expect(canMember('admin', 'inbox.manage')).toBe(true);
    expect(canMember('owner', 'inbox.manage')).toBe(true);
  });
});
