// Chiffrement zéro connaissance côté client (Web Crypto API).
// La clé AES-256 est dérivée du mot de passe via PBKDF2 (sel public fourni par
// le serveur) : elle ne quitte jamais le navigateur. Le serveur ne stocke que
// des blobs AES-GCM illisibles sans cette clé.

const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

function b64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function bufToB64(buf) {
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

// --- PKI client (phase 4) : ECDH P-256, challenge-response, ECIES ---

export async function generateEcKeyPair(extractable = false) {
  return crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, extractable, ['deriveBits']);
}

export async function exportSpkiB64(pubKey) {
  const der = await crypto.subtle.exportKey('spki', pubKey);
  return bufToB64(der);
}

export async function importSpkiB64(spkiB64) {
  return crypto.subtle.importKey('spki', b64ToBuf(spkiB64), { name: 'ECDH', namedCurve: 'P-256' }, true, []);
}

export async function signChallenge(privKey, message) {
  // ECDH key re-imported as ECDSA for signing (same P-256 key material)
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', privKey);
  const signKey = await crypto.subtle.importKey('pkcs8', pkcs8, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signKey, new TextEncoder().encode(message));
  return bufToB64(sig);
}

async function eciesDeriveKey(privKey, epubB64) {
  const epub = await importSpkiB64(epubB64);
  const shared = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: epub }, privKey, 256,
  );
  const baseKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode('flow-vault-wrap') },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function eciesWrap(pubSpkiB64, rawKeyBytes) {
  // format : 2 octets (longueur SPKI éphemère, big-endian) + SPKI brut + iv + ct
  const epubPair = await generateEcKeyPair(true);
  const epubDer = new Uint8Array(await crypto.subtle.exportKey('spki', epubPair.publicKey));
  const key = await eciesDeriveKey(epubPair.privateKey, pubSpkiB64);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, rawKeyBytes));
  const packed = new Uint8Array(2 + epubDer.byteLength + IV_BYTES + ct.byteLength);
  packed[0] = (epubDer.byteLength >> 8) & 0xff;
  packed[1] = epubDer.byteLength & 0xff;
  packed.set(epubDer, 2);
  packed.set(iv, 2 + epubDer.byteLength);
  packed.set(ct, 2 + epubDer.byteLength + IV_BYTES);
  return bufToB64(packed.buffer);
}

export async function eciesUnwrap(privKey, wrapB64) {
  const packed = new Uint8Array(b64ToBuf(wrapB64));
  const epubLen = (packed[0] << 8) | packed[1];
  const epubDer = packed.slice(2, 2 + epubLen);
  const iv = packed.slice(2 + epubLen, 2 + epubLen + IV_BYTES);
  const ct = packed.slice(2 + epubLen + IV_BYTES);
  const key = await eciesDeriveKey(privKey, bufToB64(epubDer.buffer));
  const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  return new Uint8Array(raw);
}
