import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/db', () => ({ execSQL: vi.fn(), querySQL: vi.fn(async () => []) }));

import { hashPassword, verifyPassword } from '../utils/auth';

// Hash no formato antigo: SHA-256 de (senha + salt fixo), em hex.
const legacy = async (password: string) => {
  const data = new TextEncoder().encode(password + 'psychology-dashboard-salt');
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
};

describe('senha de acesso', () => {
  it('gera PBKDF2 com salt aleatório', async () => {
    const a = await hashPassword('segredo1');
    const b = await hashPassword('segredo1');
    expect(a).toMatch(/^pbkdf2\$310000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });

  it('confere a senha no formato novo', async () => {
    const stored = await hashPassword('segredo1');
    expect(await verifyPassword('segredo1', stored)).toEqual({ ok: true, needsUpgrade: false });
    expect((await verifyPassword('errada', stored)).ok).toBe(false);
  });

  it('aceita o hash antigo e pede conversão', async () => {
    const stored = await legacy('minhasenha');
    expect(await verifyPassword('minhasenha', stored)).toEqual({ ok: true, needsUpgrade: true });
    expect(await verifyPassword('outra', stored)).toEqual({ ok: false, needsUpgrade: false });
  });

  it('recusa quando não há senha guardada', async () => {
    expect((await verifyPassword('x', null)).ok).toBe(false);
  });
});
