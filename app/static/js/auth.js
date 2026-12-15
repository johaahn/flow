// Logique de la page de connexion (testable unitairement).

// unlock n'est plus appelé ici : la clé est re-dérivée côté page principale.

export function validateCredentials(username, password) {
  if (!username || !username.includes('@')) {
    return { ok: false, error: 'Email invalide' };
  }
  if (!password || password.length < 8) {
    return { ok: false, error: 'Mot de passe trop court (8 caractères min.)' };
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
  const sessionSelect = document.getElementById('session-select');

  // combo des sessions enregistrées : sélection -> pré-remplit email + token fusionné
  async function refreshSessions() {
    const { getSessions } = await import('./tokens.js');
    const sessions = getSessions();
    sessionSelect.innerHTML = '<option value="">— Nouvelle session —</option>'
      + sessions.map((s, i) => `<option value="${i}">${s.name} (${s.username})</option>`).join('');
  }
  refreshSessions();
  sessionSelect.addEventListener('change', async () => {
    const { getSessions } = await import('./tokens.js');
    const s = getSessions()[Number(sessionSelect.value)];
    if (s) {
      document.getElementById('username').value = s.username;
      document.getElementById('password').value = s.token; // token fusionné pré-rempli
    }
  });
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
      stashUnlock(username, password);
      // la session est nommée par le serveur : « nom cabinet - nom utilisateur »
      const { getTokens, saveTokens, upsertSession } = await import('./tokens.js');
      upsertSession(body.session_name || username, username, password); // password = token saisi (fusionné ou non)
      // tokens saisis UNE SEULE FOIS : s'ils ne sont pas déjà conservés, on demande le token client
      const existing = getTokens();
      if (existing && existing.token_user && existing.token_cabinet && existing.token_client) {
        window.location.href = '/';
      } else {
        form.hidden = true;
        sessionSelect.hidden = true;
        document.getElementById('token-form').hidden = false;
        if (body.token_cabinet) document.getElementById('token-cabinet').value = body.token_cabinet;
        window.__pendingUser = { username, password, token_cabinet: body.token_cabinet };
      }
    } else {
      // 401/400 : on reste sur la page d'authentification
      showMessage(message, body.error || 'Identifiants invalides', false);
    }
  });

  // saisie unique des tokens cabinet/client (persistés en localStorage)
  const tokenForm = document.getElementById('token-form');
  tokenForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const { saveTokens } = await import('./tokens.js');
    const pending = window.__pendingUser || {};
    saveTokens({
      token_user: pending.password,               // token fusionné [cabinet]-[user] ou token user
      token_cabinet: pending.token_cabinet || document.getElementById('token-cabinet').value.trim(), // serveur ou saisi une fois
      token_client: document.getElementById('token-client').value.trim(),
    });
    window.location.href = '/';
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
      stashUnlock(username, password);
      const { getTokens, upsertSession } = await import('./tokens.js');
      upsertSession(body.session_name || username, username, password);
      const existing = getTokens();
      if (existing && existing.token_user && existing.token_cabinet && existing.token_client) {
        window.location.href = '/';
      } else {
        form.hidden = true;
        if (sessionSelect) sessionSelect.hidden = true;
        document.getElementById('token-form').hidden = false;
        window.__pendingUser = { username, password, token_cabinet: body.token_cabinet };
      }
    } else {
      showMessage(message, body.error || 'Erreur lors de la création du compte', false);
    }
  });
}

// Le mot de passe transite par sessionStorage (onglet courant uniquement, jamais
// persisté sur disque) pour re-dériver la clé de chiffrement après le rechargement
// de page qui suit le login. Il est consommé puis effacé au déverrouillage.
function stashUnlock(username, password) {
  try {
    sessionStorage.setItem('flow-unlock', JSON.stringify({ user: username, password }));
  } catch (e) { /* sessionStorage indisponible */ }
}
