import { describe, it, expect } from 'vitest';
import { validateUsername } from '../../src/auth.js';

describe('validateUsername', () => {
  it('accepte un email valide', () => {
    expect(validateUsername('jui@example.com')).toEqual({ ok: true });
  });

  it('rejette un email invalide', () => {
    expect(validateUsername('pas-un-email').ok).toBe(false);
  });


});
