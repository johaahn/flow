// EF-2 : synchronisation multi-fenêtres. IndexedDB étant partagé par origine,
// une fenêtre qui écrit relit simplement le store ; le bus sert à déclencher
// le re-rendu dans les autres fenêtres ouvertes.

const CHANNEL = 'flow-app';
const PING_KEY = 'flow-ping';

let bc = null;
try {
  bc = new BroadcastChannel(CHANNEL);
} catch (e) {
  bc = null;
}

export function notifyChanged() {
  const at = String(Date.now());
  try {
    if (bc) bc.postMessage({ type: 'data-changed', at });
  } catch (e) { /* canal indisponible */ }
  try {
    localStorage.setItem(PING_KEY, at);
  } catch (e) { /* stockage indisponible */ }
}

export function onRemoteChange(cb) {
  if (bc) {
    bc.onmessage = (ev) => {
      if (ev.data && ev.data.type === 'data-changed') cb();
    };
  }
  window.addEventListener('storage', (ev) => {
    if (ev.key === PING_KEY) cb();
  });
}
