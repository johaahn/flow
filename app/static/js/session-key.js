// Clé de session zéro connaissance : clé AES-256-GCM aléatoire du coffre,
// conservée uniquement en mémoire vive (jamais dans localStorage). Elle est
// dé-enveloppée au démarrage depuis le blob serveur : soit via la clé privée du
// certificat client (RSA-OAEP), soit via le PRF de la clé de sécurité (WebAuthn,
// HKDF → AES). Aucun mot de passe n'est impliqué.

let sessionKey = null;
let sessionUser = null;
// Phase 1 : clés par (client, exercice) — map exercice -> CryptoKey AES-GCM
const exerciseKeys = new Map();

export function setSessionKey(key, user) {
  sessionKey = key;
  sessionUser = user;
}

export function getSessionKey() {
  return sessionKey;
}

export function setExerciseKey(exercice, key) {
  exerciseKeys.set(String(exercice), key);
}

export function getExerciseKey(exercice) {
  return exerciseKeys.get(String(exercice)) || null;
}

export function getSessionUser() {
  return sessionUser;
}

export function isUnlocked() {
  return sessionKey !== null;
}

export function lock() {
  sessionKey = null;
  sessionUser = null;
  exerciseKeys.clear();
}

export async function unlockWithVaultKey(vaultKey, user) {
  setSessionKey(vaultKey, user);
  return vaultKey;
}
