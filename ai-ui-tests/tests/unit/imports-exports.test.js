import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

// Garde-fou anti-régression : un module client qui importe un nom qui n'est pas
// exporté par le module cible fait planter tout le bundle au chargement
// (ex. b64ToBuf importé de crypto-client.js sans export → main.js ne démarre plus,
// tous les tests e2e flask bloquent). Ce test vérifie statiquement que chaque
// import nommé des modules app/static/js existe bien en export du module cible.

const here = dirname(fileURLToPath(import.meta.url));
const jsDir = resolve(here, '../../../app/static/js');

function exportsOf(file) {
  const src = readFileSync(file, 'utf8');
  const names = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|class)\s+([A-Za-z0-9_$]+)/g)) names.add(m[1]);
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) names.add(name);
    }
  }
  if (/export\s+default/.test(src)) names.add('default');
  return names;
}

describe('cohérence imports/exports des modules client', () => {
  it('chaque import nommé existe en export du module cible', () => {
    const files = readdirSync(jsDir).filter((f) => f.endsWith('.js') && !f.startsWith('vendor'));
    const errors = [];
    for (const f of files) {
      const src = readFileSync(join(jsDir, f), 'utf8');
      for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/g)) {
        const target = resolve(jsDir, m[2]);
        if (!target.endsWith('.js') || !readdirSync(jsDir).includes(basename(target))) continue;
        const exported = exportsOf(target);
        for (const part of m[1].split(',')) {
          const name = part.trim().split(/\s+as\s+/)[0].trim();
          if (name && !exported.has(name)) errors.push(`${f} importe '${name}' depuis ${m[2]} — non exporté`);
        }
      }
    }
    expect(errors, errors.join('\n')).toEqual([]);
  });
});

function basename(p) { return p.split('/').pop(); }
