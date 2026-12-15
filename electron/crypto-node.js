// Chiffrement côté app Electron (Node) — même format que le client web
// (PBKDF2-SHA256 100k + AES-256-GCM, blob base64(iv|ct)). Permet au store local
// Electron d'être chiffré au repos et de se synchroniser en blob chiffré avec le
// serveur Flask (zéro connaissance, identique au client web).

import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';

const ITERATIONS = 100000;
const IV_BYTES = 12;

export function newSaltB64() {
  return randomBytes(16).toString('base64');
}

export function deriveKeyNode(password, saltB64) {
  return pbkdf2Sync(String(password), Buffer.from(saltB64, 'base64'), ITERATIONS, 32, 'sha256');
}

export function encryptJsonNode(key, obj) {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, ct, tag]).toString('base64');
}

export function decryptJsonNode(key, blobB64) {
  const raw = Buffer.from(blobB64, 'base64');
  const iv = raw.subarray(0, IV_BYTES);
  const tag = raw.subarray(raw.length - 16);
  const ct = raw.subarray(IV_BYTES, raw.length - 16);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ct), decipher.final()]);
  return JSON.parse(plain.toString('utf8'));
}
