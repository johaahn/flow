// Chiffrement zéro connaissance côté client (Web Crypto API).
// La clé AES-256 est dérivée du mot de passe via PBKDF2 (sel public fourni par
// le serveur) : elle ne quitte jamais le navigateur. Le serveur ne stocke que
// des blobs AES-GCM illisibles sans cette clé.

const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export function b64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export async function deriveKey(password, saltB64) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: b64ToBuf(saltB64),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function newSaltB64() {
  return bufToB64(crypto.getRandomValues(new Uint8Array(SALT_BYTES)));
}

export async function encryptJson(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const plaintext = new TextEncoder().encode(JSON.stringify(obj));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  const packed = new Uint8Array(IV_BYTES + ct.byteLength);
  packed.set(iv, 0);
  packed.set(new Uint8Array(ct), IV_BYTES);
  return bufToB64(packed.buffer);
}

export async function decryptJson(key, blobB64) {
  const packed = new Uint8Array(b64ToBuf(blobB64));
  const iv = packed.slice(0, IV_BYTES);
  const ct = packed.slice(IV_BYTES);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return JSON.parse(new TextDecoder().decode(plain));
}

export async function sha256B64(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return bufToB64(digest);
}

export async function sha1Hex(text) {
  const digest = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// --- PKI client (phase 4) : RSA-2048, challenge-response RSA-PSS, enveloppement RSA-OAEP ---

export async function generateRsaKeyPair(extractable = false) {
  return crypto.subtle.generateKey(
    { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    extractable, ['wrapKey', 'unwrapKey', 'encrypt', 'decrypt', 'sign'],
  );
}

export async function exportSpkiB64(pubKey) {
  const der = await crypto.subtle.exportKey('spki', pubKey);
  return bufToB64(der);
}

export async function importSpkiB64(spkiB64) {
  return crypto.subtle.importKey(
    'spki', b64ToBuf(spkiB64),
    { name: 'RSA-OAEP', hash: 'SHA-256' }, true, ['encrypt', 'wrapKey'],
  );
}

export async function signChallenge(privKey, message) {
  // la paire RSA-OAEP est réimportée en RSA-PSS pour signer le challenge
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privKey);
  const signKey = await crypto.subtle.importKey(
    'pkcs8', pkcs8, { name: 'RSA-PSS', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign(
    { name: 'RSA-PSS', saltLength: 32 }, signKey, new TextEncoder().encode(message),
  );
  return bufToB64(sig);
}

export async function rsaOaepWrap(pubSpkiB64, rawKeyBytes) {
  const pub = await importSpkiB64(pubSpkiB64);
  const ct = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pub, rawKeyBytes);
  return bufToB64(ct);
}

export async function rsaOaepUnwrap(privKey, wrapB64) {
  const raw = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privKey, b64ToBuf(wrapB64));
  return new Uint8Array(raw);
}

// --- Clé de coffre AES-256-GCM aléatoire (plus de dérivation par mot de passe) ---

export async function generateVaultKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function exportVaultKeyB64(key) {
  return bufToB64(await crypto.subtle.exportKey('raw', key));
}

export async function importVaultKeyB64(b64) {
  return crypto.subtle.importKey('raw', b64ToBuf(b64), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Clé d'enveloppement AES dérivée du PRF WebAuthn (clé de sécurité type YubiKey)
export async function hkdfAesKey(prfB64, info = 'flow-user-blob') {
  const base = await crypto.subtle.importKey('raw', b64ToBuf(prfB64), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF', hash: 'SHA-256',
      salt: new TextEncoder().encode('flow-wrap-v1'),
      info: new TextEncoder().encode(info),
    },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}
