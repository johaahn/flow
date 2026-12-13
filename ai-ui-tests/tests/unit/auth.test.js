import { describe, it, expect } from 'vitest';
import { validateCredentials } from '../../src/auth.js';

describe('validateCredentials', () => {
  it('accepte un email et un mot de passe valides', () => {
    expect(validateCredentials('jui@example.com', 'supersecret')).toEqual({ ok: true });
  });

  it('rejette un email invalide', () => {
    expect(validateCredentials('pas-un-email', 'supersecret').ok).toBe(false);
  });

  it('rejette un mot de passe trop court', () => {
    const result = validateCredentials('jui@example.com', 'court');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/trop court/);
  });

  it('rejette un mot de passe vide', () => {
    expect(validateCredentials('jui@example.com', '').ok).toBe(false);
  });
});
