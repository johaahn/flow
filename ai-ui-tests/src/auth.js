// Logique métier pure : testée SANS navigateur (Vitest), donc déterministe.
// Même règles que l'app Flask (app/static/js/auth.js). Aucun mot de passe : certificat ou clé de sécurité.

export function validateUsername(email) {
  if (!email || !email.includes('@')) {
    return { ok: false, error: 'Email invalide' };
  }
  return { ok: true };
}

export function showMessage(element, text, success) {
  element.textContent = text;
  element.dataset.state = success ? 'ok' : 'error';
}
