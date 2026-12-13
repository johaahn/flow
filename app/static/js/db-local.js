// Base de données locale (IndexedDB) : persiste entre les redémarrages du PC.
// Structure miroir de la base serveur : comptes, journaux, ecritures, change_blocks.

const DB_NAME = 'flow-local';
const DB_VERSION = 2;

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('comptes')) db.createObjectStore('comptes', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('journaux')) db.createObjectStore('journaux', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('ecritures')) db.createObjectStore('ecritures', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('exercices')) db.createObjectStore('exercices', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('change_blocks')) db.createObjectStore('change_blocks', { keyPath: 'id', autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAll(store) {
  const db = await openDb();
  const t = db.transaction(store, 'readonly');
  return reqToPromise(t.objectStore(store).getAll());
}

export async function put(store, value) {
  const db = await openDb();
  return tx(db, store, 'readwrite', (s) => s.put(value));
}

export async function del(store, id) {
  const db = await openDb();
  return tx(db, store, 'readwrite', (s) => s.delete(id));
}

export async function clearStore(store) {
  const db = await openDb();
  return tx(db, store, 'readwrite', (s) => s.clear());
}

export async function replaceAll(store, items) {
  await clearStore(store);
  for (const item of items) await put(store, item);
}

// --- Blocs de changement (file d'attente hors ligne) ---

// EF-3 : anti-duplication multi-fenêtres. Un bloc portant une clé d'idempotence
// déjà présente en file n'est pas remis en file (IndexedDB étant partagé entre
// fenêtres, la vérification est fiable même avec plusieurs onglets ouverts).
export async function enqueueChange(block) {
  const db = await openDb();
  if (block.key) {
    const existing = await getAll('change_blocks');
    const found = existing.find((c) => c.key === block.key);
    if (found) return found.id;
  }
  const id = await tx(db, 'change_blocks', 'readwrite', (s) => s.add({ ...block, created_at: new Date().toISOString() }));
  return id;
}

export async function getChanges() {
  return getAll('change_blocks');
}

export async function clearChanges() {
  return clearStore('change_blocks');
}

export async function removeChange(id) {
  return del('change_blocks', id);
}
