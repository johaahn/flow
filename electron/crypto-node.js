// Chiffrement côté app Electron (Node) — AES-256-GCM, blob base64(iv|ct|tag),
// identique au client web. La clé AES du coffre n'est plus dérivée d'un mot de
// passe : elle est aléatoire et dé-enveloppée depuis le user_blob du serveur
// (RSA-OAEP vers le certificat client). Zéro connaissance, aucun mot de passe.

import crypto from 'node:crypto';
import {
  createCipheriv, createDecipheriv, createPrivateKey, createPublicKey,
  privateDecrypt, publicEncrypt, randomBytes,
} from 'node:crypto';

const { RSA_PKCS1_PSS_PADDING, RSA_PKCS1_OAEP_PADDING } = crypto.constants;

const IV_BYTES = 12;

export function newSaltB64() {
  return randomBytes(16).toString('base64');
}

// Clé de coffre aléatoire (32 octets) — remplace l'ancienne dérivation PBKDF2.
export function randomVaultKey() {
  return randomBytes(32);
}

export function signChallengeNode(pemKey, message) {
  const key = createPrivateKey(pemKey);
  return crypto.sign('sha256', Buffer.from(message, 'utf8'), {
    key, padding: RSA_PKCS1_PSS_PADDING, saltLength: 32,
  });
}

export function spkiDerFromPem(pemKey) {
  return createPublicKey(createPrivateKey(pemKey)).export({ type: 'spki', format: 'der' });
}

export function rsaOaepWrapNode(pemKey, rawBytes) {
  const pub = createPublicKey(createPrivateKey(pemKey));
  return publicEncrypt({ key: pub, padding: RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(rawBytes));
}

export function rsaOaepUnwrapNode(pemKey, wrapBuf) {
  const key = createPrivateKey(pemKey);
  return privateDecrypt({ key, padding: RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(wrapBuf));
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
