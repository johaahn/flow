// Logique de la page de connexion (testable unitairement).
// Aucun mot de passe : certificat client ou clé de sécurité (WebAuthn) uniquement.

export function validateUsername(username) {
  if (!username || !username.includes('@')) {
    return { ok: false, error: 'Email invalide' };
  }
  return { ok: true };
}

export function showMessage(element, text, success) {
  element.textContent = text;
  element.dataset.state = success ? 'ok' : 'error';
}

if (typeof document !== 'undefined') {
  document.getElementById('btn-webauthn-login').addEventListener('click', async () => {
    const msg = document.getElementById('webauthn-message');
    const username = document.getElementById('username').value.trim();
    const v = validateUsername(username);
    if (!v.ok) { showMessage(msg, v.error, false); return; }
    const { securityKeyLogin } = await import('./webauthn-client.js');
    const res = await securityKeyLogin(username);
    if (!res.ok) showMessage(msg, res.error || 'Échec de la connexion par clé de sécurité', false);
  });
}

// --- Connexion par certificat (phase 2 UI) ---
if (typeof document !== 'undefined') {
  import('./pki-client.js').then(async (pki) => {
    const sel = document.getElementById('cert-select');
    const msg = document.getElementById('cert-message');
    const refresh = async () => {
      const ids = await pki.listCertIdentities();
      sel.innerHTML = '';
      for (const id of ids) {
        const opt = document.createElement('option');
        opt.value = id.serial;
        opt.textContent = `${id.username} (${id.serial})`;
        sel.appendChild(opt);
      }
    };
    await refresh();

    document.getElementById('btn-cert-import').addEventListener('click', async () => {
      const file = document.getElementById('cert-file').files[0];
      const pass = document.getElementById('cert-pass').value;
      if (!file || !pass) { msg.textContent = 'Fichier .p12 et passphrase requis.'; return; }
      try {
        const id = await pki.importCertFile(file, pass);
        msg.textContent = `Certificat chargé : ${id.username} (${id.serial})`;
        await refresh();
      } catch (e) {
        msg.textContent = 'Import impossible : ' + e.message;
      }
    });

    document.getElementById('btn-cert-login').addEventListener('click', async () => {
      const serial = sel.value;
      const id = (await pki.listCertIdentities()).find((c) => c.serial === serial);
      if (!id) { msg.textContent = 'Sélectionnez un certificat.'; return; }
      const res = await pki.certLogin(id.username, id.serial);
      if (res.ok) window.location.href = '/';
      else msg.textContent = res.error || 'Échec de la connexion par certificat';
    });
  });
}
