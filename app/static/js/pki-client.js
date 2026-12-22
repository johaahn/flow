// PKI client (phase 4) : identités par certificat stockées localement, login par
// challenge-response signé, dé-enveloppement du blob de clés du serveur (ECIES).
// La clé privée est un CryptoKey ECDH **non extractible** stocké dans IndexedDB
// (Electron : trousseau OS via le pont natif —voir electron/main.js).
// NB : l'import/export PKCS#12 nécessite un parseur JS (dépendance à ajouter côté web) ;
// en attendant, le bundle de certificat est un JSON {username, serial, spki, pkcs8}.

import {
  generateEcKeyPair, exportSpkiB64, signChallenge,
  eciesWrap, eciesUnwrap, bufToB64, b64ToBuf,
} from './crypto-client.js';

const DB_NAME = 'flow-pki';
const STORE_KEYS = 'privkeys';
const STORE_CERTS = 'certs';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_KEYS);
      req.result.createObjectStore(STORE_CERTS);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbPut(store, key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function dbGet(store, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbAll(store) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

// --- Identités ---

export async function saveCertIdentity(username, serial, spkiB64, privKey) {
  await dbPut(STORE_KEYS, serial, privKey);
  await dbPut(STORE_CERTS, serial, { username, serial, spki_b64: spkiB64, not_after: '' });
}

export async function listCertIdentities() {
  return dbAll(STORE_CERTS);
}

export async function getPrivKey(serial) {
  return dbGet(STORE_KEYS, String(serial));
}

export async function generateCertIdentity(username) {
  const pair = await generateEcKeyPair(true);
  const spki = await exportSpkiB64(pair.publicKey);
  const serial = crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  return {
    username, serial, spki,
    bundle: { username, serial, spki, pkcs8_b64: bufToB64(pkcs8) },
    privKey: pair.privateKey, pubKey: pair.publicKey,
  };
}

export function downloadCertBundle(bundle) {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `flow-cert-${bundle.username}-${bundle.serial}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export async function registerCertOnServer(username, serial, spkiB64) {
  const r = await fetch('/api/pki/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, serial, spki_b64: spkiB64, cert_der_b64: spkiB64, not_after: '2030-01-01' }),
  });
  return r.json();
}

// --- Login par certificat ---

export async function certLogin(username, serial) {
  const privKey = await getPrivKey(serial);
  if (!privKey) return { ok: false, error: 'Certificat non chargé sur ce poste' };
  const ch = await (await fetch(`/api/auth/challenge?username=${encodeURIComponent(username)}&serial=${serial}`)).json();
  if (!ch.ok) return ch;
  const signature = await signChallenge(privKey, ch.challenge);
  const r = await fetch('/api/auth/cert-login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, serial, signature }),
  });
  return r.json();
}

// --- Blob de clés : unwrap ECIES ---

export async function fetchAndUnwrapUserBlob(serial) {
  const privKey = await getPrivKey(serial);
  if (!privKey) throw new Error('Clé privée introuvable');
  const r = await (await fetch('/api/keys/blob')).json();
  if (!r.ok || !r.wrap_b64) return { ok: true, keys: {}, version: r.version || 0 };
  const raw = await eciesUnwrap(privKey, r.wrap_b64);
  const keys = JSON.parse(new TextDecoder().decode(raw));
  return { ok: true, keys, version: r.version };
}

export async function pushUserBlob(serial, keysObj, expectedVersion) {
  const privKey = await getPrivKey(serial);
  const cert = (await listCertIdentities()).find((c) => c.serial === String(serial));
  if (!privKey || !cert) throw new Error('Identité inconnue');
  const raw = new TextEncoder().encode(JSON.stringify(keysObj));
  const wrap = await eciesWrap(cert.spki_b64, raw);
  const r = await fetch('/api/keys/blob', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wrap_b64: wrap, expected_version: expectedVersion }),
  });
  return r.json();
}

export { eciesWrap, eciesUnwrap, b64ToBuf };
