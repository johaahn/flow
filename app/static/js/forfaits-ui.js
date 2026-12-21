// Formulaire de configuration du barème kilométrique et des forfaits (panier
// repas) — monté dans la vue Analytique du client ET dans le panneau Analytique
// compta (expert/comptable) : le barème est configurable par le client ou l'expert.
// Zéro connaissance serveur : config stockée en local (chiffrée dans le blob).
// Le paramètre `prefix` distingue les IDs des deux instances montées dans la page.

import { getConfigNF, saveConfigNF } from './notefrais-session.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Monte le formulaire dans le conteneur donné ; retourne une fonction de re-render.
export function mountForfaitsConfig(container, prefix = 'fc') {
  if (!container) return async () => {};
  const id = (n) => `${prefix}-${n}`;
  const sel = (n) => `#${id(n)}`;
  const cls = (n) => `.${id(n)}`;

  async function render() {
    const cfg = await getConfigNF();
    container.innerHTML = `
      <div class="form-row">
        <label>Panier repas HT (€/repas)</label>
        <input type="number" min="0" step="0.01" id="${id('panier-ht')}" value="${cfg.panier_repas_ht}" />
        <label>TVA panier (%)</label>
        <input type="number" min="0" step="0.01" id="${id('panier-tva')}" value="${cfg.panier_repas_tva}" />
      </div>
      <h4>Barème kilométrique (€/km par puissance fiscale)</h4>
      <div class="table-scroll">
        <table id="${id('bareme-table')}" tabindex="0">
          <thead><tr><th>Puissance fiscale</th><th>€/km</th><th></th></tr></thead>
          <tbody>
            ${(cfg.bareme_km || []).map((b, i) => `<tr>
              <td><input type="text" class="${id('cv')}" data-i="${i}" value="${esc(b.cv)}" /></td>
              <td><input type="number" min="0" step="0.001" class="${id('eur')}" data-i="${i}" value="${b.eur_km}" /></td>
              <td><button type="button" class="${id('suppr')}" data-i="${i}">✕</button></td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="form-row">
        <button type="button" id="${id('add-palier')}">+ Ajouter un palier</button>
        <button type="button" id="${id('save')}">Enregistrer la configuration</button>
      </div>
      <p class="form-error" role="alert" id="${id('msg')}"></p>`;
    container.querySelector(sel('add-palier')).addEventListener('click', () => {
      const tbody = container.querySelector(sel('bareme-table') + ' tbody');
      const i = tbody.children.length;
      const tr = document.createElement('tr');
      tr.innerHTML = `<td><input type="text" class="${id('cv')}" data-i="${i}" value="" placeholder="ex. 5 CV" /></td>
        <td><input type="number" min="0" step="0.001" class="${id('eur')}" data-i="${i}" value="0" /></td>
        <td><button type="button" class="${id('suppr')}" data-i="${i}">✕</button></td>`;
      tr.querySelector(cls('suppr')).addEventListener('click', () => tr.remove());
      tbody.appendChild(tr);
    });
    container.querySelectorAll(cls('suppr')).forEach((b) => b.addEventListener('click', () => b.closest('tr').remove()));
    container.querySelector(sel('save')).addEventListener('click', async () => {
      const bareme_km = [...container.querySelectorAll(sel('bareme-table') + ' tbody tr')].map((tr) => ({
        cv: tr.querySelector(cls('cv')).value,
        eur_km: Number(tr.querySelector(cls('eur')).value) || 0,
      })).filter((b) => b.cv);
      const r = await saveConfigNF({
        bareme_km,
        panier_repas_ht: Number(container.querySelector(sel('panier-ht')).value) || 0,
        panier_repas_tva: Number(container.querySelector(sel('panier-tva')).value) || 0,
      });
      container.querySelector(sel('msg')).textContent = r.error || 'Configuration enregistrée (chiffrée localement).';
    });
  }

  return render;
}
