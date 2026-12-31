// Vue admin : génération, téléchargement, renouvellement et révocation des
// certificats utilisateurs (génération côté client, serveur = partie publique seule).

import { generateCertIdentity, downloadCertP12, registerCertOnServer, listCertIdentities, getPrivKey, saveCertIdentity } from './pki-client.js';
import { exportSpkiB64 } from './crypto-client.js';

function $(id) {
  return document.getElementById(id);
}

async function refreshUsers() {
  const r = await (await fetch('/api/users')).json();
  const sel = $('cert-user');
  sel.innerHTML = '';
  for (const u of r.users || []) {
    const opt = document.createElement('option');
    opt.value = u.username;
    opt.textContent = `${u.username} (${u.role})`;
    sel.appendChild(opt);
  }
}

async function refreshCerts() {
  const r = await (await fetch('/api/pki/certs')).json();
  const tbody = document.querySelector('#certs-table tbody');
  tbody.innerHTML = '';
  for (const c of r.certs || []) {
    const tr = document.createElement('tr');
    const etat = c.revoked_at ? 'révoqué' : 'actif';
    tr.innerHTML = `<td></td><td></td><td></td><td></td><td></td>`;
    tr.children[0].textContent = c.username;
    tr.children[1].textContent = c.serial;
    tr.children[2].textContent = c.not_after || '—';
    tr.children[3].textContent = etat;
    const td = tr.children[4];
    if (!c.revoked_at) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Révoquer';
      btn.addEventListener('click', async () => {
        await fetch('/api/pki/revoke', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: c.username, serial: c.serial }),
        });
        refreshCerts();
      });
      td.appendChild(btn);
    }
    tbody.appendChild(tr);
  }
}

async function generateForSelected(renew) {
  const username = $('cert-user').value;
  const passphrase = $('cert-passphrase').value;
  const status = $('cert-admin-status');
  if (!username) { status.textContent = 'Sélectionnez un utilisateur.'; return; }
  if (!passphrase || passphrase.length < 8) { status.textContent = 'Passphrase 8 caractères min.'; return; }
  status.textContent = 'Génération côté client…';
  const identity = await generateCertIdentity(username);
  const endpoint = renew ? '/api/pki/renew' : '/api/pki/register';
  const reg = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username, serial: identity.serial, spki_b64: identity.spki,
      cert_der_b64: identity.spki, not_after: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString().slice(0, 10),
    }),
  }).then((r) => r.json());
  if (!reg.ok) { status.textContent = 'Erreur serveur : ' + (reg.error || ''); return; }
  await downloadCertP12(identity, passphrase);
  status.textContent = `Certificat ${renew ? 'renouvelé' : 'généré'} pour ${username} (serial ${identity.serial}) — .p12 téléchargé, à transférer manuellement sur son poste.`;
  refreshCerts();
}

export function setupAdminCerts() {
  if (!$('btn-cert-generate')) return;
  // la section n'est visible que pour l'administrateur (panel-users) : ne rien
  // appeler du tout pour les autres rôles (évite les 403 inutiles)
  fetch('/api/me').then((r) => r.json()).then((me) => {
    if (!me.ok || me.role !== 'administrateur') return;
    refreshUsers();
    refreshCerts();
  }).catch(() => {});
  $('btn-cert-generate').addEventListener('click', () => generateForSelected(false));
  $('btn-cert-renew').addEventListener('click', () => generateForSelected(true));
}
