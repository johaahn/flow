// Multi-serveurs de synchro (app Electron uniquement) : configuration de plusieurs
// serveurs zéro connaissance (ex. serveur en ligne Flow + serveur du cabinet),
// synchro de tous les serveurs à tour de rôle, et refus des serveurs dont l'api_version
// est inférieure au minimum supporté (check fait côté main avant connexion).

export function setupSyncServers() {
  const local = window.flowLocal;
  if (!local || typeof local.listSyncServers !== 'function') return; // navigateur : pas de multi-serveurs
  const tab = document.getElementById('tab-serveurs');
  if (tab) tab.hidden = false;

  const $ = (id) => document.getElementById(id);
  const tbody = document.querySelector('#serveurs-table tbody');
  const msg = $('serveurs-msg');
  const resultList = $('serveurs-sync-result');

  function dire(texte) {
    if (msg) msg.textContent = texte;
  }

  async function render() {
    const r = await local.listSyncServers();
    const servers = (r && r.ok && r.servers) || [];
    tbody.innerHTML = '';
    for (const s of servers) {
      const tr = document.createElement('tr');
      const tdNom = document.createElement('td');
      tdNom.textContent = s.name || '';
      const tdUrl = document.createElement('td');
      tdUrl.textContent = s.url || '';
      const tdUser = document.createElement('td');
      tdUser.textContent = s.username || '';
      const tdApi = document.createElement('td');
      tdApi.textContent = s.api_version ? `v${s.api_version}` : '—';
      const tdActions = document.createElement('td');
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = 'Supprimer';
      del.addEventListener('click', async () => {
        await local.removeSyncServer(s.id);
        await render();
      });
      tdActions.appendChild(del);
      tr.append(tdNom, tdUrl, tdUser, tdApi, tdActions);
      tbody.appendChild(tr);
    }
  }

  const form = $('serveur-form');
  if (form) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const r = await local.saveSyncServer({
        name: $('serveur-nom').value.trim(),
        url: $('serveur-url').value.trim(),
        username: $('serveur-user').value.trim(),
        certKeyPem: await readFileText($('serveur-cert')),
      });
      if (!r || !r.ok) {
        dire(r && r.error ? r.error : 'Serveur non enregistré');
        return;
      }
      form.reset();
      dire(`Serveur « ${r.server.name || r.server.url} » enregistré.`);
      await render();
    });
  }

  const btnAll = $('btn-sync-all');
  if (btnAll) {
    btnAll.addEventListener('click', async () => {
      btnAll.disabled = true;
      dire('Synchronisation en cours…');
      if (resultList) resultList.innerHTML = '';
      try {
        const r = await local.sync({});
        if (!r || !r.results || r.results.length === 0) {
          dire(r && r.error ? r.error : 'Aucun serveur configuré');
          return;
        }
        for (const res of r.results) {
          const li = document.createElement('li');
          if (res.ok) {
            li.textContent = `✔ ${res.server || res.url} — ${res.direction === 'pulled' ? 'tiré' : 'poussé'} (hash ${String(res.hash || '').slice(0, 12)}…)`;
          } else if (res.incompatible) {
            li.textContent = `✖ ${res.server || res.url} — REFUSÉ : api_version ${res.api_version} < minimum supporté (la fonction vault doit être inchangée)`;
          } else if (res.conflict) {
            li.textContent = `⚠ ${res.server || res.url} — conflit 409 (hash courant ${String(res.current_hash || '').slice(0, 12)}…) : tirer puis rejouë des blocs locaux`;
          } else {
            li.textContent = `✖ ${res.server || res.url} — ${res.error || 'erreur'}`;
          }
          resultList.appendChild(li);
        }
        const okCount = r.results.filter((x) => x.ok).length;
        dire(`${okCount}/${r.results.length} serveur(s) synchronisé(s).`);
      } catch (err) {
        dire(`Erreur : ${err && err.message ? err.message : err}`);
      } finally {
        btnAll.disabled = false;
      }
    });
  }

  render();
}
