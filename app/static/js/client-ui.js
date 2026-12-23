// MVP rôle client (EF-51..EF-63) — vues du rôle « client » : tableau de bord,
// documents commerciaux, tiers, catalogue, banque Powens, notes de frais,
// messagerie. Un module par domaine métier, rendus dans les panels de index.html.
// Toute la logique métier reste côté client (zéro connaissance serveur).

import { getAll, put } from './db-local.js';
import { notifyChanged, onRemoteChange } from './bus.js';
import {
  creerDocument, modifierDocument, listerDocuments, convertirDevisEnFacture,
  validerFactureOut, enregistrerPaiementIn, supprimerDocument,
  statutRelance, relancesDues, enregistrerRelance, genererPain001,
  documentVersPdfLines, calculerTotaux,
} from './commerce.js';
import {
  creerProduit, modifierProduit, archiverProduit, listerProduits, alertesStock,
} from './catalogue.js';
import { creerTiers, modifierTiers, archiverTiers, listerTiers, rechercherTiers } from './tiers.js';
import { calculerDashboard } from './dashboard.js';
import { envoyerMessage, listerMessages, marquerLus, nonLus } from './messages.js';
import {
  getConfig as getPowensConfig, saveConfig as savePowensConfig, buildAuthorizeUrl,
  echangerCode, enregistrerConnexion, synchroniserBanque, rapprochementPowens, SCOPE_AIS_ONLY,
} from './banque-powens.js';
import { soumettreNoteFrais, listerNotesFrais, validerNoteFrais } from './notefrais.js';
import { listerSessions, approuverSession, refuserSession } from './notefrais-session.js';
import { telechargerPdfNoteFrais } from './notefrais-pdf.js';
import { creerSection, listerSections, supprimerSection } from './analytique.js';
import { mountForfaitsConfig } from './forfaits-ui.js';
import { buildPdf, downloadBlob } from './pdf.js';
import { currentClient } from './sync.js';

const $ = (id) => document.getElementById(id);
const NF = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt = (v) => NF.format(Number(v) || 0);
const fmtEur = (v) => `${fmt(v)}\u00A0€`;
const fmtDate = (iso) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso || '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const STATUT_LABELS = {
  brouillon: 'Brouillon', envoye: 'Envoyée', paye: 'Payée', en_retard: 'En retard',
  recu: 'Reçue', a_payer: 'À payer', converti: 'Converti',
};

// Onglets du rôle client (EF-51) : seuls ceux-là sont visibles pour ce rôle.
export const CLIENT_VIEWS = [
  { tab: 'tab-dashboard', panel: 'panel-dashboard', label: 'Dashboard', render: renderDashboard },
  { tab: 'tab-documents', panel: 'panel-documents', label: 'Documents', render: renderDocuments },
  { tab: 'tab-tiers', panel: 'panel-tiers', label: 'Tiers', render: renderTiersView },
  { tab: 'tab-catalogue', panel: 'panel-catalogue', label: 'Catalogue', render: renderCatalogue },
  { tab: 'tab-banque', panel: 'panel-banque', label: 'Banque', render: renderBanque },
  { tab: 'tab-notefrais-client', panel: 'panel-notefrais-client', label: 'Notes de frais', render: renderNotesFrais },
  { tab: 'tab-analytique-client', panel: 'panel-analytique-client', label: 'Analytique', render: renderAnalytiqueClient },
  { tab: 'tab-messages', panel: 'panel-messages', label: 'Messagerie', render: renderMessages },
];

// Visibilité par rôle (V-ORG-1) : le rôle « client » ne voit QUE ces onglets.
export function applyClientRoleVisibility(role) {
  const isClient = role === 'client';
  for (const v of CLIENT_VIEWS) {
    const tab = $(v.tab);
    if (tab) tab.hidden = !isClient;
  }
  const COMPTA_TABS = [
    'tab-ecritures', 'tab-comptes', 'tab-exercices', 'tab-cerfa',
    'tab-changes', 'tab-history', 'tab-fec', 'tab-clients', 'tab-users', 'tab-modeles',
    'tab-immobilisations', 'tab-inventaire', 'tab-analytique',
  ];
  for (const t of COMPTA_TABS) {
    const el = $(t);
    if (!el) continue;
    if (isClient) el.hidden = true;
    // hors rôle client : on ne touche pas à tab-clients / tab-users (règles admin/expert
    // gérées par applyRoleVisibility dans main.js) ; les autres redeviennent visibles.
    else if (t !== 'tab-clients' && t !== 'tab-users') el.hidden = false;
  }
  // EF-75 : le rôle « client » voit la vue Traitement, mais UNIQUEMENT le sous-onglet
  // « Imports » (initier un import PDF, listing des imports, pièces + analytique + avis).
  const tabTraitement = $('tab-traitement');
  if (tabTraitement) tabTraitement.hidden = false;
  if (isClient) {
    document.querySelectorAll('#panel-traitement .sub-tab').forEach((b) => {
      b.hidden = b.id !== 'subtab-imports';
    });
  }
}

let docSub = 'out';
let tiersSub = 'clients';
let catalogueSub = 'services';
let documentEnCours = null; // brouillon édité dans la modale

// ---------- Dashboard (EF-59) ----------

async function renderDashboard() {
  const el = $('dashboard-resume');
  if (!el) return;
  const d = await calculerDashboard();
  el.innerHTML = `
    <div class="cards">
      <div class="card"><h3>Solde bancaire</h3><p id="dash-solde">${fmtEur(d.solde)}</p></div>
      <div class="card"><h3>CA du mois</h3><p id="dash-ca">${fmtEur(d.ca_mois)}</p></div>
      <div class="card"><h3>Charges du mois</h3><p id="dash-charges">${fmtEur(d.charges_mois)}</p></div>
      <div class="card"><h3>TVA due</h3><p id="dash-tva">${fmtEur(d.tva_due)}</p></div>
      <div class="card"><h3>À encaisser</h3><p id="dash-a-encaisser">${fmtEur(d.a_encaisser)}</p></div>
    </div>
    <h3>Prévisionnel de trésorerie</h3>
    <table id="dash-prev-table"><thead><tr><th>30 j</th><th>60 j</th><th>90 j</th></tr></thead>
    <tbody><tr>
      <td id="dash-prev-30">${fmtEur(d.prevision[30])}</td>
      <td id="dash-prev-60">${fmtEur(d.prevision[60])}</td>
      <td id="dash-prev-90">${fmtEur(d.prevision[90])}</td>
    </tr></tbody></table>
    <h3>Alertes stock</h3>
    <ul id="dash-alertes">${d.alertes_stock.length
      ? d.alertes_stock.map((p) => `<li>${esc(p.nom)} : ${p.stock_qty} restant(s) (seuil ${p.stock_alerte})</li>`).join('')
      : '<li>Aucune alerte.</li>'}</ul>`;
}

// ---------- Documents commerciaux (EF-52/54/55/56/62) ----------

async function renderDocuments() {
  const tbody = document.querySelector('#doc-com-table tbody');
  if (!tbody) return;
  const filtreStatut = $('flt-doc-statut').value;
  let docs = await listerDocuments({});
  docs = docs.filter((d) => {
    if (docSub === 'devis') return d.type === 'devis';
    if (docSub === 'out') return d.type === 'facture' && d.sens === 'out';
    return d.type === 'facture' && d.sens === 'in';
  });
  if (filtreStatut) docs = docs.filter((d) => statutRelance(d) === filtreStatut || d.statut === filtreStatut);
  const tiers = await getAll('tiers');
  const nomTiers = (id) => (tiers.find((t) => t.id === id) || {}).nom || '—';
  tbody.innerHTML = docs.map((d) => {
    const statut = statutRelance(d);
    const actions = [];
    actions.push(`<button type="button" class="doc-pdf" data-id="${d.id}">PDF</button>`);
    if (d.type === 'devis' && d.statut !== 'converti') {
      actions.push(`<button type="button" class="doc-convertir" data-id="${d.id}">Convertir en facture</button>`);
    }
    if (d.type === 'facture' && d.sens === 'out' && d.statut === 'brouillon') {
      actions.push(`<button type="button" class="doc-valider" data-id="${d.id}">Valider / envoyer</button>`);
    }
    if (d.type === 'facture' && d.sens === 'in' && d.statut === 'a_payer') {
      actions.push(`<button type="button" class="doc-payer" data-id="${d.id}">Payer</button>`);
    }
    if (d.type === 'facture' && d.sens === 'out' && statut === 'en_retard') {
      actions.push(`<button type="button" class="doc-relancer" data-id="${d.id}">Relancer</button>`);
    }
    if (d.statut === 'brouillon') {
      actions.push(`<button type="button" class="doc-suppr" data-id="${d.id}">Supprimer</button>`);
    }
    return `<tr>
      <td>${esc(d.numero)}</td><td>${d.type === 'devis' ? 'Devis' : 'Facture'}</td>
      <td>${esc(nomTiers(d.tiers_id))}</td><td>${fmtDate(d.date)}</td>
      <td>${fmtDate(d.echeance)}</td><td>${fmtEur(d.totaux.ttc)}</td>
      <td>${STATUT_LABELS[statut] || statut}</td><td>${actions.join(' ')}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="8">Aucun document.</td></tr>';
  tbody.querySelectorAll('.doc-pdf').forEach((b) => b.addEventListener('click', () => telechargerPdf(Number(b.dataset.id))));
  tbody.querySelectorAll('.doc-convertir').forEach((b) => b.addEventListener('click', () => convertir(Number(b.dataset.id))));
  tbody.querySelectorAll('.doc-valider').forEach((b) => b.addEventListener('click', () => valider(Number(b.dataset.id))));
  tbody.querySelectorAll('.doc-payer').forEach((b) => b.addEventListener('click', () => payer(Number(b.dataset.id))));
  tbody.querySelectorAll('.doc-relancer').forEach((b) => b.addEventListener('click', () => relancer(Number(b.dataset.id))));
  tbody.querySelectorAll('.doc-suppr').forEach((b) => b.addEventListener('click', () => suppr(Number(b.dataset.id))));
}

async function telechargerPdf(id) {
  const docs = await getAll('doc_commerciaux');
  const doc = docs.find((d) => d.id === id);
  if (!doc) return;
  const tiers = await getAll('tiers');
  const t = tiers.find((x) => x.id === doc.tiers_id);
  const societe = $('client-select') ? $('client-select').selectedOptions[0]?.textContent || '' : '';
  const { titre, lines } = documentVersPdfLines(doc, t, societe);
  // EF-64 / EF-65 : thème + logo personnalisés (100 % côté client)
  const td = await import('./theme-doc.js');
  const theme = await td.getThemeDoc();
  const logoRow = await td.getLogo();
  let logo = null;
  if (logoRow && logoRow.type !== 'image/svg+xml') {
    const bytes = td.dataUrlToBytes(logoRow.data);
    const { width, height } = td.imageDimensions(logoRow.type, bytes);
    logo = { data: bytes, type: logoRow.type, width, height };
  }
  const pdf = buildPdf(titre, lines, { couleur: theme.couleur, police: theme.police, logo });
  downloadBlob(`${doc.numero}.pdf`, new Blob([pdf], { type: 'application/pdf' }));
}

async function convertir(id) {
  const r = await convertirDevisEnFacture(id);
  if (r.error) { alert(r.error); return; }
  notifyChanged();
  await renderDocuments();
}

async function valider(id) {
  const r = await validerFactureOut(id);
  if (r.error) { alert(r.error); return; }
  notifyChanged();
  await renderDocuments();
  await renderDashboard();
}

async function payer(id) {
  const docs = await getAll('doc_commerciaux');
  const doc = docs.find((d) => d.id === id);
  const tiers = await getAll('tiers');
  const t = tiers.find((x) => x.id === doc.tiers_id);
  const cfg = await getPowensConfig();
  const compte = cfg && cfg.comptes && cfg.comptes[0] ? cfg.comptes[0].iban_masque : '';
  const p = genererPain001({ facture: doc, tiers: t, compteBanque: compte, reference: `FLOW-${doc.numero}` });
  if (p.error) { alert(p.error); return; }
  // Le virement est préparé localement (pain.001) et soumis via le propre canal
  // de paiement de la banque du client — Flow ne pousse rien via Powens (AIS-only).
  downloadBlob(`${doc.numero}-virement-pain001.xml`, new Blob([p.xml], { type: 'application/xml' }));
  const r = await enregistrerPaiementIn(id, { date: new Date().toISOString().slice(0, 10), montant: p.montant, banqueRef: 'pain.001' });
  if (r.error) { alert(r.error); return; }
  notifyChanged();
  await renderDocuments();
  await renderDashboard();
}

async function relancer(id) {
  const docs = await getAll('doc_commerciaux');
  const doc = docs.find((d) => d.id === id);
  const dues = relancesDues(doc);
  for (const r of dues) await enregistrerRelance(id, r);
  notifyChanged();
  await renderDocuments();
}

async function suppr(id) {
  const r = await supprimerDocument(id);
  if (r.error) { alert(r.error); return; }
  notifyChanged();
  await renderDocuments();
}

// --- Modale éditeur de document (devis / facture) ---

async function ouvrirModaleDocument(type, sens) {
  const tiers = await getAll('tiers');
  const el = $('modal-document');
  if (!el) return;
  documentEnCours = { type, sens, lignes: [] };
  $('doc-modal-titre').textContent = type === 'devis' ? 'Nouveau devis' : (sens === 'out' ? 'Nouvelle facture de vente' : 'Nouvelle facture fournisseur');
  $('doc-tiers').innerHTML = '<option value="">— Choisir un tiers —</option>' + tiers
    .filter((t) => !t.archive && (type === 'devis' || sens === 'out' ? t.type === 'client' || t.type === 'les_deux' || !t.type : true))
    .map((t) => `<option value="${t.id}">${esc(t.nom)}</option>`).join('');
  $('doc-date').value = new Date().toISOString().slice(0, 10);
  $('doc-echeance').value = '';
  document.querySelector('#doc-lignes tbody').innerHTML = '';
  $('doc-totaux').textContent = '';
  el.hidden = false;
}

function ajouterLigneModale() {
  const tbody = document.querySelector('#doc-lignes tbody');
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><input class="lg-desc" type="text" placeholder="Description" /></td>
    <td><input class="lg-qty" type="number" min="0" step="0.01" value="1" /></td>
    <td><input class="lg-prix" type="number" min="0" step="0.01" value="0" /></td>
    <td><select class="lg-tva"><option value="0">0 %</option><option value="5.5">5,5 %</option><option value="10">10 %</option><option value="20" selected>20 %</option></select></td>
    <td><input class="lg-remise" type="number" min="0" max="100" step="0.01" value="0" /></td>
    <td><button type="button" class="lg-suppr">✕</button></td>`;
  tr.querySelector('.lg-suppr').addEventListener('click', () => { tr.remove(); majTotauxModale(); });
  tr.querySelectorAll('input,select').forEach((i) => i.addEventListener('input', majTotauxModale));
  tbody.appendChild(tr);
  majTotauxModale();
}

function lignesModale() {
  return [...document.querySelector('#doc-lignes tbody').children].map((tr) => ({
    description: tr.querySelector('.lg-desc').value,
    qty: Number(tr.querySelector('.lg-qty').value) || 0,
    prix_ht: Number(tr.querySelector('.lg-prix').value) || 0,
    tva_taux: Number(tr.querySelector('.lg-tva').value) || 0,
    remise: Number(tr.querySelector('.lg-remise').value) || 0,
  }));
}

function majTotauxModale() {
  const t = calculerTotaux(lignesModale());
  $('doc-totaux').textContent = `HT ${fmtEur(t.ht)} — TVA ${fmtEur(t.tva)} — TTC ${fmtEur(t.ttc)}`;
}

async function enregistrerModaleDocument() {
  const tiersId = Number($('doc-tiers').value) || null;
  const date = $('doc-date').value;
  const echeance = $('doc-echeance').value || null;
  const lignes = lignesModale();
  const r = await creerDocument({ type: documentEnCours.type, sens: documentEnCours.sens, tiers_id: tiersId, date, echeance, lignes });
  if (r.error) { alert(r.error); return; }
  $('modal-document').hidden = true;
  notifyChanged();
  await renderDocuments();
}

// ---------- Tiers (EF-61) ----------

async function renderTiersView() {
  const tbody = document.querySelector('#tiers-client-table tbody');
  if (!tbody) return;
  const type = tiersSub === 'clients' ? 'client' : 'fournisseur';
  const tiers = await listerTiers(type);
  tbody.innerHTML = tiers.map((t) => `<tr>
      <td>${esc(t.nom)}</td><td>${esc(t.siret || '')}</td><td>${esc(t.email || '')}</td>
      <td>${esc(t.iban || '')}</td><td>${t.delai_paiement_jours ?? 30} j</td>
      <td>${esc(t.compte_aux || '')}</td>
      <td><button type="button" class="tiers-archiver" data-id="${t.id}">Archiver</button></td>
    </tr>`).join('') || '<tr><td colspan="7">Aucun tiers.</td></tr>';
  tbody.querySelectorAll('.tiers-archiver').forEach((b) => b.addEventListener('click', async () => {
    await archiverTiers(Number(b.dataset.id));
    notifyChanged();
    await renderTiersView();
  }));
}

async function creerTiersDepuisForm() {
  const type = tiersSub === 'clients' ? 'client' : 'fournisseur';
  const r = await creerTiers({
    type,
    nom: $('tr-nom').value,
    siret: $('tr-siret').value,
    email: $('tr-email').value,
    iban: $('tr-iban').value,
    bic: $('tr-bic').value,
    delai_paiement_jours: Number($('tr-delai').value) || 30,
    adresse: $('tr-adresse').value,
    cp: $('tr-cp').value,
    ville: $('tr-ville').value,
    pays: $('tr-pays').value || 'FR',
    telephone: $('tr-tel').value,
  });
  if (r.error) { $('tr-erreur').textContent = r.error; return; }
  $('tiers-form').reset();
  $('tr-erreur').textContent = '';
  notifyChanged();
  await renderTiersView();
}

// ---------- Catalogue (EF-53/63) ----------

async function renderCatalogue() {
  const tbody = document.querySelector('#catalogue-table tbody');
  if (!tbody) return;
  const type = catalogueSub === 'marchandises' ? 'marchandise' : 'service';
  const produits = await listerProduits({ type });
  tbody.innerHTML = produits.map((p) => `<tr>
      <td>${esc(p.nom)}</td><td>${esc(p.description || '')}</td>
      <td>${fmtEur(p.prix_ht)}</td><td>${p.tva_taux} %</td><td>${esc(p.unite)}</td>
      ${type === 'marchandise' ? `<td>${p.stock_qty ?? '—'} (seuil ${p.stock_alerte ?? '—'})</td>` : ''}
      <td><button type="button" class="cat-archiver" data-id="${p.id}">Archiver</button></td>
    </tr>`).join('') || '<tr><td colspan="7">Aucun produit.</td></tr>';
  tbody.querySelectorAll('.cat-archiver').forEach((b) => b.addEventListener('click', async () => {
    await archiverProduit(Number(b.dataset.id));
    notifyChanged();
    await renderCatalogue();
  }));
}

async function creerProduitDepuisForm() {
  const type = catalogueSub === 'marchandises' ? 'marchandise' : 'service';
  const r = await creerProduit({
    type,
    nom: $('cat-nom').value,
    description: $('cat-desc').value,
    prix_ht: Number($('cat-prix').value) || 0,
    prix_achat: type === 'marchandise' ? (Number($('cat-prix-achat').value) || null) : null,
    tva_taux: Number($('cat-tva').value) || 20,
    unite: $('cat-unite').value || 'unité',
    stock_qty: type === 'marchandise' ? Number($('cat-stock').value) || 0 : null,
    stock_alerte: type === 'marchandise' && $('cat-seuil').value !== '' ? Number($('cat-seuil').value) : null,
  });
  if (r.error) { $('cat-erreur').textContent = r.error; return; }
  $('catalogue-form').reset();
  $('cat-erreur').textContent = '';
  notifyChanged();
  await renderCatalogue();
}

// ---------- Banque Powens (EF-57) ----------

async function renderBanque() {
  const cfg = await getPowensConfig();
  $('banque-connecte').textContent = cfg && cfg.access_token ? 'Connecté (scope AIS read-only)' : 'Non connecté';
  $('banque-scope').textContent = `Scope demandé : « ${SCOPE_AIS_ONLY} » (jamais « payments »)`;
  const comptes = cfg && cfg.comptes ? cfg.comptes : [];
  document.querySelector('#banque-comptes tbody').innerHTML = comptes.map((c) => `<tr>
      <td>${esc(c.iban_masque)}</td><td>${esc(c.banque)}</td><td>${fmtEur(c.solde)}</td>
      <td>${c.transactions ? c.transactions.length : 0}</td>
    </tr>`).join('') || '<tr><td colspan="4">Aucun compte connecté.</td></tr>';
  $('banque-sync').textContent = cfg && cfg.dernier_sync ? `Dernière synchro : ${cfg.dernier_sync}` : '';
  if (cfg && cfg.comptes) {
    const ecritures = await getAll('ecritures');
    const comptesPcg = await getAll('comptes');
    const txs = comptes.flatMap((c) => c.transactions || []);
    const r = rapprochementPowens(txs, ecritures, comptesPcg);
    $('banque-rapprochement').textContent =
      `${r.rapprochees.length} transaction(s) rapprochée(s), ${r.lignes_non_rapprochees.length} non rapprochée(s).`;
  }
}

async function connecterPowens() {
  const cfg = await getPowensConfig();
  if (!cfg) { alert('Configurez d\'abord le connecteur Powens.'); return; }
  // V-BNQ-1 : l'URL envoyée ne contient que le scope AIS (accounts transactions).
  window.location.href = buildAuthorizeUrl(cfg, 'flow');
}

async function handleOAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (!code) return false;
  const cfg = await getPowensConfig();
  if (!cfg) return false;
  const token = await echangerCode(cfg, code);
  await enregistrerConnexion(cfg, token);
  await synchroniserBanque({ ...cfg, access_token: token });
  window.history.replaceState({}, '', window.location.pathname);
  notifyChanged();
  await renderBanque();
  return true;
}

// ---------- Notes de frais (EF-58) ----------

const STATUTS_NF_SESSION = {
  brouillon: 'Brouillon', soumis: 'Soumise', approuve: 'Approuvée',
  refuse: 'Refusée', traite: 'Comptabilisée',
};

async function renderNotesFrais() {
  const notes = await listerNotesFrais({});
  document.querySelector('#notefrais-client-table tbody').innerHTML = notes.map((n) => `<tr>
      <td>${fmtDate(n.date)}</td><td>${esc(n.categorie || '')}</td>
      <td>${fmtEur(n.montant_ttc)}</td><td>${n.tva_taux} %</td><td>${n.statut}</td>
      <td>${n.statut === 'propose' ? `<button type="button" class="nf-valider" data-id="${n.id}">Valider</button>` : ''}</td>
    </tr>`).join('') || '<tr><td colspan="6">Aucune note de frais.</td></tr>';
  document.querySelectorAll('.nf-valider').forEach((b) => b.addEventListener('click', async () => {
    const r = await validerNoteFrais(Number(b.dataset.id));
    if (r.error) { alert(r.error); return; }
    notifyChanged();
    await renderNotesFrais();
  }));
  await renderApprobationsNF();
}

// Notes de frais « sessions » des salariés : le client approuve (la note devient
// alors visible de la compta) ou refuse ; le listing PDF est téléchargeable.
async function renderApprobationsNF() {
  const tbody = document.querySelector('#nf-approbations-table tbody');
  if (!tbody) return;
  const sessions = await listerSessions({});
  tbody.innerHTML = sessions.map((s) => `<tr>
      <td>${esc(s.user_id)}</td><td>${esc(s.titre)}</td><td>${fmtEur(s.total_ttc)}</td>
      <td>${fmtDate(s.soumis_at || s.created_at)}</td>
      <td>${STATUTS_NF_SESSION[s.statut] || s.statut}${s.statut === 'refuse' && s.refuse_motif ? ` (${esc(s.refuse_motif)})` : ''}</td>
      <td>${s.statut === 'soumis'
        ? `<button type="button" class="nf-approuver" data-id="${s.id}">Approuver</button>
           <button type="button" class="nf-refuser" data-id="${s.id}">Refuser</button>` : ''}
        <button type="button" class="nf-pdf" data-id="${s.id}">PDF</button></td>
    </tr>`).join('') || '<tr><td colspan="6">Aucune note de frais salarié.</td></tr>';
  tbody.querySelectorAll('.nf-approuver').forEach((b) => b.addEventListener('click', async () => {
    const r = await approuverSession(Number(b.dataset.id), { user: currentClient() });
    $('nf-approbation-msg').textContent = r.error || 'Note approuvée — visible de la comptabilité.';
    if (!r.error) notifyChanged();
    await renderApprobationsNF();
  }));
  tbody.querySelectorAll('.nf-refuser').forEach((b) => b.addEventListener('click', async () => {
    const motif = window.prompt('Motif du refus (visible par le salarié) :') || '';
    const r = await refuserSession(Number(b.dataset.id), motif);
    $('nf-approbation-msg').textContent = r.error || 'Note refusée.';
    if (!r.error) notifyChanged();
    await renderApprobationsNF();
  }));
  tbody.querySelectorAll('.nf-pdf').forEach((b) => b.addEventListener('click', () => {
    telechargerPdfNoteFrais(Number(b.dataset.id)).catch((e) => { $('nf-approbation-msg').textContent = e.message; });
  }));
}

// ---------- Analytique client (EF salarié) : comptes analytiques + forfaits ----------

let renderForfaitsClient = null;

async function renderAnalytiqueClient() {
  const tbody = document.querySelector('#sections-client-table tbody');
  if (tbody) {
    const sections = await listerSections();
    tbody.innerHTML = sections.map((s) => `<tr>
        <td>${esc(s.code)}</td><td>${esc(s.libelle)}</td><td>${esc(s.type)}</td>
        <td><button type="button" class="sec-suppr" data-id="${s.id}">Supprimer</button></td>
      </tr>`).join('') || '<tr><td colspan="4">Aucun compte analytique.</td></tr>';
    tbody.querySelectorAll('.sec-suppr').forEach((b) => b.addEventListener('click', async () => {
      await supprimerSection(Number(b.dataset.id));
      notifyChanged();
      await renderAnalytiqueClient();
    }));
  }
  // Le formulaire barème/forfaits n'est monté qu'une fois (ne pas écraser la saisie en cours).
}

async function soumettrePhoto() {
  const input = $('nf-photo');
  const file = input.files && input.files[0];
  if (!file) return;
  const r = await soumettreNoteFrais({ photoFile: file });
  if (r.error) { $('nf-erreur').textContent = r.error; return; }
  $('nf-erreur').textContent = '';
  input.value = '';
  notifyChanged();
  await renderNotesFrais();
}

// ---------- Messagerie (EF-60) ----------

async function renderMessages() {
  const client = currentClient();
  const msgs = await listerMessages(client);
  const role = window.__flowRole || 'client';
  $('messages-list').innerHTML = msgs.map((m) => `<li class="${m.from_role} ${m.lu ? '' : 'non-lu'}">
      <strong>${esc(m.from_role)}</strong> — ${esc(m.ts)} ${m.doc_id ? `(doc #${m.doc_id})` : ''}<br>${esc(m.body)}</li>`).join('')
    || '<li>Aucun message.</li>';
  await marquerLus(client, role === 'client' ? 'client' : 'expert');
}

async function envoyerMessageUI() {
  const role = window.__flowRole || 'client';
  const r = await envoyerMessage({
    client_id: currentClient(),
    from_role: role === 'client' ? 'client' : 'expert',
    body: $('msg-body').value,
  });
  if (r.error) { $('msg-erreur').textContent = r.error; return; }
  $('msg-body').value = '';
  $('msg-erreur').textContent = '';
  await renderMessages();
}

// ---------- Amorçage ----------

export function setupClientViews(role) {
  window.__flowRole = role;

  for (const v of CLIENT_VIEWS) {
    const tab = $(v.tab);
    if (tab) tab.addEventListener('click', () => v.render());
  }

  document.querySelectorAll('#panel-documents .sub-tab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#panel-documents .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
    docSub = b.dataset.sub;
    renderDocuments();
  }));
  $('flt-doc-statut').addEventListener('change', renderDocuments);
  $('btn-nouveau-devis').addEventListener('click', () => ouvrirModaleDocument('devis', 'out'));
  $('btn-nouvelle-facture-out').addEventListener('click', () => ouvrirModaleDocument('facture', 'out'));
  $('btn-nouvelle-facture-in').addEventListener('click', () => ouvrirModaleDocument('facture', 'in'));
  $('doc-ajouter-ligne').addEventListener('click', ajouterLigneModale);
  $('doc-enregistrer').addEventListener('click', enregistrerModaleDocument);
  $('doc-annuler').addEventListener('click', () => { $('modal-document').hidden = true; });

  document.querySelectorAll('#panel-tiers .sub-tab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#panel-tiers .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
    tiersSub = b.dataset.sub;
    renderTiersView();
  }));
  $('tiers-form').addEventListener('submit', (e) => { e.preventDefault(); creerTiersDepuisForm(); });

  document.querySelectorAll('#panel-catalogue .sub-tab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#panel-catalogue .sub-tab').forEach((x) => x.classList.toggle('active', x === b));
    catalogueSub = b.dataset.sub;
    renderCatalogue();
  }));
  $('catalogue-form').addEventListener('submit', (e) => { e.preventDefault(); creerProduitDepuisForm(); });

  $('banque-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await savePowensConfig({
      base_url: $('pw-base').value, client_id: $('pw-client-id').value,
      client_secret: $('pw-secret').value, redirect_uri: $('pw-redirect').value || window.location.origin + window.location.pathname,
    });
    $('banque-erreur').textContent = r.error || 'Configuration enregistrée (localement, chiffrée).';
    if (r.ok) notifyChanged();
  });
  $('btn-pw-connecter').addEventListener('click', connecterPowens);
  $('btn-pw-sync').addEventListener('click', async () => {
    const cfg = await getPowensConfig();
    const r = await synchroniserBanque(cfg);
    $('banque-erreur').textContent = r.error || `${r.nbComptes} compte(s), ${r.nbTransactions} transaction(s) synchronisés.`;
    if (r.ok) { notifyChanged(); await renderBanque(); await renderDashboard(); }
  });

  $('nf-photo').addEventListener('change', soumettrePhoto);
  $('btn-nf-import').addEventListener('click', soumettrePhoto);

  $('messages-form').addEventListener('submit', (e) => { e.preventDefault(); envoyerMessageUI(); });

  // Comptes analytiques configurables par le client + barème/forfaits (client ou expert)
  $('sec-client-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await creerSection({
      code: $('sec-client-code').value,
      libelle: $('sec-client-libelle').value,
      type: $('sec-client-type').value,
    });
    $('sec-client-erreur').textContent = r.error || '';
    if (!r.error) { $('sec-client-form').reset(); notifyChanged(); await renderAnalytiqueClient(); }
  });
  renderForfaitsClient = mountForfaitsConfig($('forfaits-config-client'), 'fcc');
  if (renderForfaitsClient) renderForfaitsClient(); // monté une fois, pas re-rendu à chaque refresh

  // EF-64 / EF-65 : personnalisation des PDF (thème + logo)
  (async () => {
    const td = await import('./theme-doc.js');
    const theme = await td.getThemeDoc();
    $('pdf-couleur').value = theme.couleur;
    $('pdf-police').value = theme.police;
    $('btn-pdf-theme').addEventListener('click', async () => {
      const r = await td.saveThemeDoc({ couleur: $('pdf-couleur').value, police: $('pdf-police').value });
      $('pdf-theme-msg').textContent = r.error || 'Thème enregistré (chiffré localement).';
      if (r.ok) notifyChanged();
    });
    $('pdf-logo').addEventListener('change', async (e) => {
      const f = e.target.files && e.target.files[0];
      const r = f ? await td.saveLogo(f) : { error: 'Aucun fichier' };
      $('pdf-theme-msg').textContent = r.error || `Logo « ${r.logo.nom} » enregistré (chiffré localement).`;
      if (r.ok) notifyChanged();
    });
    $('btn-pdf-logo-suppr').addEventListener('click', async () => {
      await td.deleteLogo();
      $('pdf-logo').value = '';
      $('pdf-theme-msg').textContent = 'Logo supprimé.';
      notifyChanged();
    });
  })();

  onRemoteChange(() => {
    if (!$('panel-dashboard').hidden) renderDashboard();
    if (!$('panel-documents').hidden) renderDocuments();
    if (!$('panel-messages').hidden) renderMessages();
    if (!$('panel-notefrais-client').hidden) renderNotesFrais();
    if (!$('panel-analytique-client').hidden) renderAnalytiqueClient();
  });

  handleOAuthCallback();
}
