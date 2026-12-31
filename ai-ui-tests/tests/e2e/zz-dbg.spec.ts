import { test, expect } from '@playwright/test';
import { loginAs } from './tests/e2e/helpers';

test('dbg unlock', async ({ page }) => {
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE ERR:', m.text()); });
  page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
  await loginAs(page, 'dbg@example.com');
  const state = await page.evaluate(async () => {
    const sk = await import('/static/js/session-key.js');
    const me = await (await fetch('/api/me')).json();
    const blob = await (await fetch('/api/keys/blob')).json();
    return { unlocked: sk.isUnlocked(), me, blob: { ok: blob.ok, hasWrap: !!blob.wrap_b64, hasPrf: !!blob.wrap_prf_b64 } };
  });
  console.log('STATE:', JSON.stringify(state));
});
