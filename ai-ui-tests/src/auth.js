// Logique métier pure : testée SANS navigateur (Vitest), donc déterministe.
// Même règles que l'app Flask (app/static/js/auth.js).

export function validateCredentials(email, password) {
  if (!email || !email.includes('@')) {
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
