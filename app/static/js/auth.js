// Logique de la page de connexion (testable unitairement).

// unlock n'est plus appelé ici : la clé est re-dérivée côté page principale.

export function validateCredentials(username, password) {
  if (!username || !username.includes('@')) {
    return { ok: false, error: 'Email invalide' };
  }
  if (!password || password.length < 10) {
    return { ok: false, error: 'Mot de passe trop court (10 caractères min.)' };
  }
  return { ok: true };
}

export function showMessage(element, text, success) {
  element.textContent = text;
  element.dataset.state = success ? 'ok' : 'error';
}

async function postAuth(url, username, password) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return res.json().then((body) => ({ status: res.status, body }));
}

if (typeof document !== 'undefined') {
  const form = document.getElementById('login-form');
  const message = document.getElementById('message');
  const btnRegister = document.getElementById('btn-register');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;
    const result = validateCredentials(username, password);
    if (!result.ok) {
      showMessage(message, result.error, false);
      return;
    }
    const { status, body } = await postAuth('/login', username, password);
    if (body.ok) {
      window.location.href = '/';
    } else {
      showMessage(message, body.error || 'Identifiants invalides', false);
    }
  });

  btnRegister.addEventListener('click', async () => {
    const username = document.getElementById('username').value.trim();
    const password = document.getElementById('password').value;
    const result = validateCredentials(username, password);
    if (!result.ok) {
      showMessage(message, result.error, false);
      return;
    }
    const { body } = await postAuth('/register', username, password);
    if (body.ok) {
      window.location.href = '/';
    } else {
      showMessage(message, body.error || 'Erreur lors de la création du compte', false);
    }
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
