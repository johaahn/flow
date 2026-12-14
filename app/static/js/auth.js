// Logique de la page de connexion (testable unitairement).

import { unlock } from './session-key.js';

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
      if (body.salt) await unlock(password, body.salt, username);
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
      if (body.salt) await unlock(password, body.salt, username);
      window.location.href = '/';
    } else {
      showMessage(message, body.error || 'Erreur lors de la création du compte', false);
    }
  });
}
