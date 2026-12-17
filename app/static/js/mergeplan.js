// EF-47 : planification des fusions (pull/merge du blob serveur).
// - auto à l'authentification, manuel via « Synchroniser maintenant », et auto différée
//   quand l'opérateur « donne la main » (validation, changement de vue, 3 s d'inactivité)
// - jamais pendant un travail en cours (import FEC, saisie, édition de cellule, OCR…) :
//   la fusion est mise en attente et exécutée dès que le travail se termine.

let busyCount = 0;
let mergePending = false;
let serverAhead = false;
let merging = false;
let mergeFn = null;
const listeners = new Set();

export function onMergeState(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function emit() {
  const st = { busyCount, mergePending, serverAhead, merging };
  for (const cb of listeners) cb(st);
}

export function mergeState() {
  return { busyCount, mergePending, serverAhead, merging };
}

// Appelé par withBusy / asWork / édition de cellule / formulaire dirty :
// bloque toute fusion automatique pendant la durée.
export function beginWork() {
  busyCount++;
  emit();
}

export function endWork() {
  busyCount = Math.max(0, busyCount - 1);
  if (busyCount === 0 && mergePending && !merging) {
    mergePending = false;
    doMerge('auto-différée');
  }
  emit();
}

export function setServerAhead(v) {
  serverAhead = !!v;
  emit();
}

export function setMergeFn(fn) {
  mergeFn = fn;
}

// EF-47 : exécute fn comme « travail en cours » (bloque les fusions auto pendant ce temps).
export async function asWork(fn) {
  beginWork();
  try {
    return await fn();
  } finally {
    endWork();
  }
}

// cause : 'auth' | 'sse' | 'manuel' | 'yield' | 'auto-différée'
export async function requestMerge(cause = 'auto') {
  if (busyCount > 0) {
    mergePending = true; // travail en cours : on ne l'interrompt pas
    emit();
    return { deferred: true, cause };
  }
  return doMerge(cause);
}

async function doMerge(cause) {
  if (merging || !mergeFn) return { merged: false, cause };
  merging = true;
  emit();
  try {
    const r = await mergeFn(cause);
    return { merged: true, cause, ...(r || {}) };
  } finally {
    merging = false;
    serverAhead = false;
    mergePending = false;
    emit();
  }
}
