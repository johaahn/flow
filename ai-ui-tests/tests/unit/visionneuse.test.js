import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock d'IndexedDB (db-local.js) : store documents en mémoire
const stores = {};
vi.mock('../../../app/static/js/db-local.js', () => ({
  getAll: async (s) => [...(stores[s] || [])],
  put: async (s, v) => { stores[s] = stores[s] || []; stores[s].push(v); return v.id; },
}));

// Le module visionneuse garde la popup dans un état module : on le réinitialise
// entre chaque test pour isoler la fenêtre nommée.
let afficherPieceJustificative, ouvrirVisionneuse, visionneuseOuverte;
beforeEach(async () => {
  vi.resetModules();
  ({ afficherPieceJustificative, ouvrirVisionneuse, visionneuseOuverte } =
    await import('../../../app/static/js/visionneuse.js'));
});

function fakePopup() {
  return {
    closed: false,
    messages: [],
    focused: 0,
    document: { open: vi.fn(), write: vi.fn(), close: vi.fn() },
    postMessage(msg) { this.messages.push(msg); },
    focus() { this.focused++; },
  };
}

let popups;
let openCalls;

beforeEach(() => {
  for (const k of Object.keys(stores)) delete stores[k];
  stores.documents = [
    { id: 1, filename: 'facture-a.pdf', contenu: new Blob(['%PDF-a'], { type: 'application/pdf' }), type_mime: 'application/pdf' },
    { id: 2, filename: 'scan-b.png', contenu: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), type_mime: 'image/png' },
    { id: 3, filename: 'sans-contenu.pdf', contenu: null, type_mime: 'application/pdf' },
  ];
  popups = [];
  openCalls = [];
  globalThis.window = {
    open(name, target, features) {
      openCalls.push({ name, target, features });
      const p = fakePopup();
      popups.push(p);
      return p;
    },
  };
});

describe('visionneuse — popup nommée déplaçable (V-VIS-2)', () => {
  it('s\'ouvre comme une fenêtre nommée flow-visionneuse', async () => {
    await afficherPieceJustificative(1);
    expect(openCalls).toHaveLength(1);
    expect(openCalls[0].target).toBe('flow-visionneuse');
    expect(openCalls[0].name).toBe('');
    expect(visionneuseOuverte()).toBe(true);
  });

  it('envoie la pièce (blob + nom + mime) à la popup par postMessage', async () => {
    const ok = await afficherPieceJustificative(2);
    expect(ok).toBe(true);
    const msg = popups[0].messages[0];
    expect(msg.type).toBe('flow-pj');
    expect(msg.filename).toBe('scan-b.png');
    expect(msg.mime).toBe('image/png');
    expect(msg.blob).toBeInstanceOf(Blob);
  });
});

describe('visionneuse — mise à jour dynamique (V-VIS-3)', () => {
  it('une 2e écriture met à jour la même popup sans rouvrir de fenêtre', async () => {
    await afficherPieceJustificative(1);
    await afficherPieceJustificative(2);
    expect(openCalls).toHaveLength(1); // pas de nouvelle fenêtre
    expect(popups).toHaveLength(1);
    expect(popups[0].messages).toHaveLength(2);
    expect(popups[0].messages[1].filename).toBe('scan-b.png');
  });

  it('rouvre la popup si l\'utilisateur l\'a fermée', async () => {
    await afficherPieceJustificative(1);
    popups[0].closed = true;
    expect(visionneuseOuverte()).toBe(false);
    await afficherPieceJustificative(2);
    expect(openCalls).toHaveLength(2);
    expect(popups[1].messages[0].filename).toBe('scan-b.png');
  });

  it('ramène la popup au premier plan si déjà ouverte', () => {
    const p = ouvrirVisionneuse();
    const again = ouvrirVisionneuse();
    expect(openCalls).toHaveLength(1);
    expect(again).toBe(p);
    expect(p.focused).toBe(1);
  });
});

describe('visionneuse — cas limites', () => {
  it('document sans contenu ou sans document_id -> false, aucune popup', async () => {
    expect(await afficherPieceJustificative(3)).toBe(false);
    expect(await afficherPieceJustificative(999)).toBe(false);
    expect(await afficherPieceJustificative(null)).toBe(false);
    expect(openCalls).toHaveLength(0);
  });

  it('popup bloquée (window.open -> null) -> false', async () => {
    globalThis.window.open = () => null;
    expect(await afficherPieceJustificative(1)).toBe(false);
  });
});
