// WebAuthn côté client : identification par clé de sécurité (YubiKey) et
// dérivation du secret PRF servant à envelopper/dé-envelopper le blob de clés AES
// (stockage des clés sur la clé de sécurité, jamais sur le serveur en clair).

function b64uToBuf(b64u) {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function bufToB64u(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function postJson(url, body) {
  const tok = await (await fetch('/api/csrf-token')).json().catch(() => ({}));
  const headers = { 'Content-Type': 'application/json' };
  if (tok.token) headers['X-CSRF-Token'] = tok.token;
  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

// Connexion par clé de sécurité. Retourne {ok, error}. En cas de succès, le
// résultat PRF (clé d'enveloppement du blob) est conservé en sessionStorage
// pour la page principale (le déverrouillage du coffre se fera sans mot de passe).
export async function securityKeyLogin(username) {
  if (!navigator.credentials || !window.PublicKeyCredential) {
    return { ok: false, error: 'WebAuthn non supporté par ce navigateur' };
  }
  const optRes = await fetch(`/api/webauthn/login/options?username=${encodeURIComponent(username)}`);
  const opts = await optRes.json();
  if (!opts.ok) return opts;

  const publicKey = {
    challenge: b64uToBuf(opts.challenge),
    rpId: opts.rpId,
    allowCredentials: (opts.allowCredentials || []).map((c) => ({
      type: 'public-key', id: b64uToBuf(c.id),
    })),
    userVerification: opts.userVerification || 'preferred',
    timeout: 60000,
    extensions: {
      prf: { eval: { first: b64uToBuf(opts.extensions.prf.eval.first) } },
    },
  };
  let cred;
  try {
    cred = await navigator.credentials.get({ publicKey });
  } catch (e) {
    return { ok: false, error: `Clé de sécurité annulée ou non reconnue : ${e.message}` };
  }
  if (!cred) return { ok: false, error: 'Aucune clé de sécurité présentée' };

  const prfResults = cred.getClientExtensionResults().prf;
  const prfFirst = prfResults && prfResults.results && prfResults.results.first;
  if (prfFirst) {
    sessionStorage.setItem('flow-prf', bufToB64u(prfFirst));
    sessionStorage.setItem('flow-auth-method', 'webauthn');
  }

  const response = cred.response;
  const { body } = await postJson('/api/webauthn/login', {
    username,
    credId: bufToB64u(cred.rawId),
    clientDataJSON: bufToB64u(response.clientDataJSON),
    authenticatorData: bufToB64u(response.authenticatorData),
    signature: bufToB64u(response.signature),
  });
  if (body.ok) {
    window.location.href = '/';
    return { ok: true };
  }
  return body;
}

// Enregistrement d'un nouveau credential (admin enregistrant une clé pour un
// utilisateur de son cabinet). Appelé depuis la vue admin.
export async function securityKeyRegister(username) {
  const optRes = await fetch('/api/webauthn/register/options', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username }),
  });
  const opts = await optRes.json();
  if (!opts.ok) return opts;
  const publicKey = {
    challenge: b64uToBuf(opts.challenge),
    rp: opts.rp,
    user: { id: b64uToBuf(opts.user.id), name: opts.user.name, displayName: opts.user.displayName },
    pubKeyCredParams: opts.pubKeyCredParams,
    authenticatorSelection: opts.authenticatorSelection,
    attestation: opts.attestation || 'none',
    excludeCredentials: (opts.excludeCredentials || []).map((c) => ({
      type: 'public-key', id: b64uToBuf(c.id),
    })),
    timeout: 60000,
    extensions: { 'hmac-secret': true, prf: {} },
  };
  const cred = await navigator.credentials.create({ publicKey });
  if (!cred) return { ok: false, error: 'Création annulée' };
  return postJson('/api/webauthn/register', {
    clientDataJSON: bufToB64u(cred.response.clientDataJSON),
    attestationObject: bufToB64u(cred.response.attestationObject),
  }).then((r) => r.body);
}
