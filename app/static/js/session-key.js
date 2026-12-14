// Clé de session zéro connaissance : dérivée du mot de passe (PBKDF2) dans le
// navigateur, conservée uniquement en mémoire vive (jamais dans localStorage).
// Au rechargement de la page, l'utilisateur doit re-saisir son mot de passe
// (écran de déverrouillage) pour re-dériver la clé via le sel public du serveur.

import { deriveKey } from './crypto-client.js';

let sessionKey = null;
let sessionUser = null;

export function setSessionKey(key, user) {
  sessionKey = key;
  sessionUser = user;
}

export function getSessionKey() {
  return sessionKey;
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
}

export async function unlock(password, salt, user) {
  const key = await deriveKey(password, salt);
  setSessionKey(key, user);
  return key;
}
