// Génération des documents comptables côté client (zéro connaissance, EF-13/EF-14) :
// grand livre, compte de résultat, plaquette bilan, et cerfa XML à numéros de cases
// officiels (2050/2051/2052/2053/2065). Tout est calculé depuis les données locales.

import { grandLivre, compteResultat, plaquetteBilan, tva, impotSocietes } from './traitements.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const eur = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

export function grandLivreXml(ecritures, comptes, journaux, meta = {}) {
  const gl = grandLivre(ecritures, comptes, journaux);
  const lignes = [];
  for (const g of gl) {
    for (const l of g.lignes) {
      lignes.push(`    <ligne compte="${esc(g.compte)}" date="${esc(l.date)}" journal="${esc(l.journal)}" libelle="${esc(l.libelle)}" debit="${eur(l.debit)}" credit="${eur(l.credit)}" etat="${esc(l.etat)}"/>`);
    }
    lignes.push(`    <solde compte="${esc(g.compte)}" debit="${eur(g.debit)}" credit="${eur(g.credit)}" solde="${eur(g.solde)}"/>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<grand-livre siren="${esc(meta.siren || '')}" societe="${esc(meta.societe || '')}" genere-le="${new Date().toISOString()}">
${lignes.join('\n')}
</grand-livre>`;
}

export function compteResultatXml(ecritures, comptes, meta = {}) {
  const cr = compteResultat(ecritures, comptes);
  const lignes = cr.detail.map((d) => `    <compte numero="${esc(d.compte)}" montant="${eur(d.montant)}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<compte-resultat siren="${esc(meta.siren || '')}" societe="${esc(meta.societe || '')}">
  <produits total="${eur(cr.produits)}"/>
  <charges total="${eur(cr.charges)}"/>
${lignes.join('\n')}
  <resultat valeur="${eur(cr.resultat)}"/>
</compte-resultat>`;
}

export function plaquetteXml(ecritures, comptes, meta = {}) {
  const bilan = plaquetteBilan(ecritures, comptes);
  const cr = compteResultat(ecritures, comptes);
  const lignes = bilan.detail.map((d) => `    <poste compte="${esc(d.compte)}" montant="${eur(d.montant)}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<plaquette siren="${esc(meta.siren || '')}" societe="${esc(meta.societe || '')}">
  <actif total="${eur(bilan.actif)}"/>
  <passif total="${eur(bilan.passif)}"/>
${lignes.join('\n')}
  <compte-resultat produits="${eur(cr.produits)}" charges="${eur(cr.charges)}" resultat="${eur(cr.resultat)}"/>
</plaquette>`;
}

// --- Cerfa à numéros de cases (mapping simplifié mais structuré, 2050/2051/2052/2053/2065) ---

function compteNumero(comptes, id) {
  return comptes.find((c) => c.id === id)?.numero || String(id);
}

export function cerfaXml(cerfa, ecritures, comptes, meta = {}) {
  const cr = compteResultat(ecritures, comptes);
  const bilan = plaquetteBilan(ecritures, comptes);
  const cases = [];
  const put = (code, libelle, montant) => cases.push({ code, libelle, montant: eur(montant) });

  if (cerfa === '2052') { // charges (classe 6)
    for (const e of ecritures) {
      const n = compteNumero(comptes, e.compte_id);
      if (n.startsWith('6')) put(n, `Compte ${n}`, Number(e.debit) - Number(e.credit));
    }
    put('60', 'Total charges', cr.charges);
  } else if (cerfa === '2053') { // produits (classe 7)
    for (const e of ecritures) {
      const n = compteNumero(comptes, e.compte_id);
      if (n.startsWith('7')) put(n, `Compte ${n}`, Number(e.credit) - Number(e.debit));
    }
    put('70', 'Total produits', cr.produits);
  } else if (cerfa === '2050') { // bilan actif
    for (const e of ecritures) {
      const n = compteNumero(comptes, e.compte_id);
      const solde = Number(e.debit) - Number(e.credit);
      if (['2', '3', '5'].includes(n[0]) || (n[0] === '4' && solde >= 0)) put(n, `Compte ${n}`, solde);
    }
    put('TOTAL', 'Total actif', bilan.actif);
  } else if (cerfa === '2051') { // bilan passif
    for (const e of ecritures) {
      const n = compteNumero(comptes, e.compte_id);
      const solde = Number(e.credit) - Number(e.debit);
      if (n[0] === '1' || (n[0] === '4' && solde > 0)) put(n, `Compte ${n}`, solde);
    }
    put('12', 'Résultat de l\'exercice', cr.resultat);
    put('TOTAL', 'Total passif', bilan.passif + cr.resultat);
  } else if (cerfa === '2065') { // IS
    const is = impotSocietes(cr.resultat);
    put('IS', 'Résultat comptable', cr.resultat);
    put('2058', 'Impôt sur les bénéfices', is.is);
  }

  const lignes = cases.map((c) => `  <case code="${esc(c.code)}" libelle="${esc(c.libelle)}" montant="${c.montant}"/>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<formulaire numero="${cerfa}" siren="${esc(meta.siren || '')}" societe="${esc(meta.societe || '')}" genere-le="${new Date().toISOString()}">
${lignes.join('\n')}
</formulaire>`;
}

// --- Rendu texte (pour PDF) ---

// Annexe comptable (jointe à la liasse fiscale) : identité, exercice, méthodes
// comptables et faits marquants (notes éditables, persistées dans le store `liasses`).
export function annexeXml(ecritures, comptes, meta = {}) {
  const cr = compteResultat(ecritures, comptes);
  const ex = meta.exercice || {};
  const notes = (meta.notes || '').trim();
  const faits = notes ? notes.split('\n').map((l) => `    <fait>${esc(l)}</fait>`).join('\n') : '    <fait>Aucun fait marquant déclaré.</fait>';
  return `<?xml version="1.0" encoding="UTF-8"?>
<annexe siren="${esc(meta.siren || '')}" societe="${esc(meta.societe || '')}">
  <exercice date_debut="${esc(ex.date_debut || '')}" date_fin="${esc(ex.date_fin || '')}"/>
  <methodes>
    <methode>Comptabilisation au coût historique ; TVA selon le régime réel.</methode>
    <methode>Amortissements linéaires ; durée conforme aux usages.</methode>
  </methodes>
  <faits-marquants>
${faits}
  </faits-marquants>
  <chiffres produits="${eur(cr.produits)}" charges="${eur(cr.charges)}" resultat="${eur(cr.resultat)}" nb_ecritures="${(ecritures || []).length}"/>
</annexe>`;
}

export function documentTexte(kind, ecritures, comptes, journaux, meta = {}) {
  if (kind === 'grand-livre') {
    const gl = grandLivre(ecritures, comptes, journaux);
    const out = [`GRAND LIVRE — ${meta.societe || ''} (SIREN ${meta.siren || ''})`, ''];
    for (const g of gl) {
      out.push(`Compte ${g.compte} — solde ${eur(g.solde)} EUR`);
      for (const l of g.lignes) out.push(`  ${l.date} ${l.journal} ${l.libelle}  D:${eur(l.debit)} C:${eur(l.credit)} [${l.etat}]`);
      out.push('');
    }
    return out;
  }
  if (kind === 'compte-resultat') {
    const cr = compteResultat(ecritures, comptes);
    return [`COMPTE DE RÉSULTAT — ${meta.societe || ''}`, '', `Produits : ${eur(cr.produits)} EUR`, `Charges  : ${eur(cr.charges)} EUR`, `Résultat : ${eur(cr.resultat)} EUR`];
  }
  if (kind === 'plaquette') {
    const b = plaquetteBilan(ecritures, comptes);
    const cr = compteResultat(ecritures, comptes);
    return [`PLAQUETTE BILAN — ${meta.societe || ''}`, '', `Actif : ${eur(b.actif)} EUR`, `Passif : ${eur(b.passif)} EUR`, `Résultat : ${eur(cr.resultat)} EUR`];
  }
  if (kind === 'annexe') {
    const cr = compteResultat(ecritures, comptes);
    const ex = meta.exercice || {};
    return [
      `ANNEXE — ${meta.societe || ''} (SIREN ${meta.siren || ''})`, '',
      `Exercice : ${ex.date_debut || ''} → ${ex.date_fin || ''}`,
      `Produits : ${eur(cr.produits)} EUR — Charges : ${eur(cr.charges)} EUR — Résultat : ${eur(cr.resultat)} EUR`,
      `Écritures : ${(ecritures || []).length}`, '',
      'Méthodes : coût historique, amortissements linéaires.', '',
      'Faits marquants :', ...((meta.notes || '').trim() ? meta.notes.trim().split('\n') : ['Aucun fait marquant déclaré.']),
    ];
  }
  return [kind];
}

export { tva, impotSocietes };
