// Administration (réservé au rôle administrateur, le panel est masqué sinon) :
// - extraction / import de la clé AES-256 d'accès aux données (clé de session) ;
// - export de toutes les données du cabinet et restauration sur une instance vierge.

import { bufToB64, b64ToBuf } from './crypto-client.js';
import { getSessionKey, setSessionKey, getSessionUser } from './session-key.js';
import { downloadBlob } from './pdf.js';

function $(id) {
  return document.getElementById(id);
}

function setStatus(id, msg) {
  const el = $(id);
  if (el) el.textContent = msg;
}

async function exportKey() {
  const key = getSessionKey();
  if (!key) {
    setStatus('key-status', 'Coffre verrouillé : déverrouillez-le d\'abord.');
    return;
  }
  const raw = await crypto.subtle.exportKey('raw', key);
  const b64 = bufToB64(raw);
  $('key-text').value = b64;
  setStatus('key-status', 'Clé AES-256 extraite (base64, 44 caractères). Conservez-la hors du serveur.');
}

async function importKey() {
  const b64 = ($('key-text').value || '').trim();
  if (!b64) {
    setStatus('key-status', 'Collez d\'abord une clé base64 dans la zone de texte.');
    return;
  }
  let key;
  try {
    key = await crypto.subtle.importKey('raw', b64ToBuf(b64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  } catch (e) {
    setStatus('key-status', 'Clé invalide (base64 AES-256 attendu).');
    return;
  }
  setSessionKey(key, getSessionUser());
  setStatus('key-status', 'Clé importée : le coffre est déverrouillé avec cette clé. Rechargement des données…');
  window.dispatchEvent(new CustomEvent('flow:key-imported'));
}

async function exportBackup() {
  setStatus('backup-status', 'Export en cours…');
  const resp = await fetch('/api/admin/backup');
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    setStatus('backup-status', 'Export refusé : ' + (body.error || resp.status));
    return;
  }
  const blob = await resp.blob();
  const stamp = new Date().toISOString().replace(/[:T]/g, '').slice(0, 15);
  downloadBlob(`flow-cabinet-${stamp}.json`, blob);
  setStatus('backup-status', 'Export téléchargé. À restaurer sur une instance vierge de flow.');
}

async function importBackup() {
  const file = $('backup-file').files[0];
  if (!file) {
    setStatus('backup-status', 'Choisissez d\'abord un fichier de sauvegarde.');
    return;
  }
  setStatus('backup-status', 'Restauration en cours…');
  const resp = await fetch('/api/admin/backup/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: file,
  });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok || !body.ok) {
    setStatus('backup-status', 'Restauration refusée : ' + (body.error || resp.status));
    return;
  }
  setStatus('backup-status', `Cabinet restauré (id ${body.cabinet_id}). Connectez-vous avec un compte du cabinet restauré, puis importez la clé d'accès aux données.`);
  $('backup-file').value = '';
}

export function setupAdminBackup() {
  const btnExport = $('btn-backup-export');
  if (!btnExport) return;
  btnExport.addEventListener('click', exportBackup);
  $('btn-backup-import').addEventListener('click', importBackup);
  $('btn-key-export').addEventListener('click', exportKey);
  $('btn-key-import').addEventListener('click', importKey);
}
