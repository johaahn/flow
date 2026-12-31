// PKI client (phase 4) : identités par certificat RSA-2048 stockées localement
// (clé privée non extractible dans IndexedDB ; Electron : trousseau OS), login par
// challenge-response RSA-PSS, dé-enveloppement du blob de clés serveur (RSA-OAEP).
// Bundle PKCS#12 via forge vendored (vendor/forge.min.js).

import {
  generateRsaKeyPair, exportSpkiB64, signChallenge,
  rsaOaepWrap, rsaOaepUnwrap, bufToB64, b64ToBuf,
} from './crypto-client.js';
import { importPkcs12, exportPkcs12 } from './pkcs12.js';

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
  await dbPut(STORE_CERTS, serial, { username, serial, spki_b64: spkiB64 });
}

export async function listCertIdentities() {
  return dbAll(STORE_CERTS);
}

export async function getPrivKey(serial) {
  return dbGet(STORE_KEYS, String(serial));
}

export async function generateCertIdentity(username) {
  const pair = await generateRsaKeyPair(true);
  const spki = await exportSpkiB64(pair.publicKey);
  const serial = crypto.randomUUID().replace(/-/g, '').slice(0, 16).toUpperCase();
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  return { username, serial, spki, privKey: pair.privateKey, pubKey: pair.publicKey, pkcs8 };
}

export async function downloadCertP12(identity, passphrase) {
  // certificat auto-signé généré ici (pas d'AC serveur) ; le serial fait office d'identifiant
  const certDer = await selfSignCert(identity, passphrase);
  const p12 = await exportPkcs12(identity.pkcs8, certDer, passphrase);
  const blob = new Blob([p12], { type: 'application/x-pkcs12' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `flow-cert-${identity.username}-${identity.serial}.p12`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function selfSignCert(identity) {
  // certificat auto-signé minimal via forge (CN = username, serial = identity.serial)
  const f = globalThis.forge;
  const key = f.pki.privateKeyFromAsn1(f.asn1.fromDer(f.util.createBuffer(
    Uint8Array.from(identity.pkcs8, (b) => String.fromCharCode(b)).join(''), 'binary')));
  const cert = f.pki.createCertificate();
  cert.publicKey = key.publicKey || f.pki.publicKeyFromAsn1(f.asn1.fromDer(f.util.createBuffer(
    Uint8Array.from(b64ToBuf(identity.spki), (b) => String.fromCharCode(b)).join(''), 'binary')));
  cert.serialNumber = identity.serial;
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date(Date.now() + 365 * 24 * 3600 * 1000);
  const attrs = [{ name: 'commonName', value: identity.username }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(key, 'sha256');
  return Uint8Array.from(f.asn1.toDer(f.pki.certificateToAsn1(cert)).getBytes(), (c) => c.charCodeAt(0)).buffer;
}

export async function importCertFile(file, passphrase) {
  const buf = await file.arrayBuffer();
  const { pkcs8, certDer, serial, cn } = await importPkcs12(buf, passphrase);
  const privKey = await crypto.subtle.importKey(
    'pkcs8', pkcs8, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['unwrapKey', 'decrypt'],
  );
  const spki = await crypto.subtle.exportKey('spki', await crypto.subtle.importKey(
    'pkcs8', pkcs8, { name: 'RSA-OAEP', hash: 'SHA-256' }, true, [],
  ).then((k) => crypto.subtle.exportKey('spki', k)));
  const spkiB64 = bufToB64(spki);
  const username = cn || 'inconnu';
  await saveCertIdentity(username, serial, spkiB64, privKey);
  return { username, serial, spki_b64: spkiB64 };
}

export async function registerCertOnServer(username, serial, spkiB64, certDer) {
  const r = await fetch('/api/pki/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username, serial, spki_b64: spkiB64,
      cert_der_b64: certDer ? bufToB64(certDer) : spkiB64,
      not_after: new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString().slice(0, 10),
    }),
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

// --- Blob de clés : unwrap RSA-OAEP ---

export async function fetchAndUnwrapUserBlob(serial) {
  const privKey = await getPrivKey(serial);
  if (!privKey) throw new Error('Clé privée introuvable');
  const r = await (await fetch('/api/keys/blob')).json();
  if (!r.ok || !r.wrap_b64) return { ok: true, keys: {}, version: r.version || 0 };
  const raw = await rsaOaepUnwrap(privKey, r.wrap_b64);
  const keys = JSON.parse(new TextDecoder().decode(raw));
  return { ok: true, keys, version: r.version };
}

export async function pushUserBlob(serial, keysObj, expectedVersion) {
  const privKey = await getPrivKey(serial);
  const cert = (await listCertIdentities()).find((c) => c.serial === String(serial));
  if (!privKey || !cert) throw new Error('Identité inconnue');
  const raw = new TextEncoder().encode(JSON.stringify(keysObj));
  const wrap = await rsaOaepWrap(cert.spki_b64, raw);
  const r = await fetch('/api/keys/blob', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wrap_b64: wrap, expected_version: expectedVersion }),
  });
  return r.json();
}
