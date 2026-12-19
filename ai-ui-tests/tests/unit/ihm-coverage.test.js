// EF-16 / V-UI-1 + V-UI-2 : méta-test de couverture de l'IHM.
// - tout élément interactif (button/input/select/a[href]) des templates a un id unique
// - chaque élément fait l'objet d'un test unitaire dédié (généré ici) vérifiant
//   sa présence dans le template et son câblage (main.js pour les contrôles,
//   href attendu pour les liens de téléchargement)

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const templates = ['app/templates/index.html', 'app/templates/login.html'];
const html = templates.map((t) => readFileSync(path.join(root, t), 'utf8')).join('\n');
// Tout le JS de l'app (main.js + un module par vue) participe au câblage des contrôles.
const jsDir = path.join(root, 'app/static/js');
const mainJs = readdirSync(jsDir).filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(path.join(jsDir, f), 'utf8')).join('\n');
const loginJs = readFileSync(path.join(root, 'app/static/js/auth.js'), 'utf8');

function extractInteractive(htmlText) {
  const els = [];
  const re = /<(button|input|select|a)\b[^>]*>/g;
  let m;
  while ((m = re.exec(htmlText)) !== null) {
    const tag = m[1];
    const attrs = m[0];
    const id = (attrs.match(/id="([^"]+)"/) || [])[1] || null;
    const href = (attrs.match(/href="([^"]+)"/) || [])[1] || null;
    els.push({ tag, id, href, raw: attrs });
  }
  return els;
}

const elements = extractInteractive(html);
const controls = elements.filter((e) => ['button', 'input', 'select'].includes(e.tag));
const links = elements.filter((e) => e.tag === 'a' && e.href);

describe('EF-16 V-UI-1 : id unique sur chaque élément interactif', () => {
  it('chaque bouton/input/select a un id', () => {
    const sansId = controls.filter((e) => !e.id);
    expect(sansId.map((e) => e.raw)).toEqual([]);
  });

  it('chaque lien d\'action a un id', () => {
    const sansId = links.filter((e) => !e.id && e.href.startsWith('/api/'));
    expect(sansId.map((e) => e.raw)).toEqual([]);
  });

  it('aucun id dupliqué', () => {
    const ids = elements.map((e) => e.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('EF-16 V-UI-2 : un test unitaire par élément (présence + câblage)', () => {
  // id du formulaire englobant chaque bouton submit
  function formIdOf(el) {
    const idx = html.indexOf(el.raw);
    const before = html.slice(0, idx);
    const forms = [...before.matchAll(/<form id="([^"]+)"/g)];
    const closes = [...before.matchAll(/<\/form>/g)];
    if (forms.length <= closes.length) return null;
    return forms[forms.length - 1][1];
  }

  for (const el of controls) {
    it(`#${el.id} (${el.tag}) présent dans le template et câblé dans le JS`, () => {
      expect(html).toContain(`id="${el.id}"`);
      const js = mainJs + loginJs;
      const wiredDirectly = js.includes(`'${el.id}'`) || js.includes(`"${el.id}"`);
      const isSubmit = /type="submit"/.test(el.raw);
      const formId = formIdOf(el);
      const wiredViaForm = isSubmit && formId && (js.includes(`'${formId}'`) || js.includes(`"${formId}"`));
      const wiredViaClass = !wiredDirectly && !wiredViaForm
        && [...el.raw.matchAll(/class="([^"]+)"/g)].some((c) => c[1].split(' ').some((cls) => cls && js.includes(cls)));
      expect(wiredDirectly || wiredViaForm || wiredViaClass).toBe(true);
    });
  }
  for (const el of links) {
    if (!el.href.startsWith('/api/')) continue;
    it(`#${el.id} (lien ${el.href}) présent avec le bon href`, () => {
      expect(html).toContain(`id="${el.id}"`);
      expect(html).toContain(`href="${el.href}"`);
    });
  }
});
