// EF-41 — Gestion des devises (spéc : docs/traitements/devises.md, design simplifié v2.91).
// Pas de store d'historique de taux : chaque écriture porte sa devise avec la date
// (champs `devise`, `montant_devise`, `taux_change`) ; au traitement (clôture ou
// règlement) on récupère EN LIGNE les taux nécessaires (cours BCE via Frankfurter),
// si besoin — la saisie manuelle reste le fallback hors ligne.
// Conversion : art. 321-1 ANC 2014-03 (taux de la date d'opération) ; écarts latents
// à la clôture art. 321-5 (476/477) ; écart réalisé au règlement art. 322-1 (666/767).
// Les écritures d'écart sont proposées en BROUILLON (validation expert, vue Écritures).

export const TAUX_API = 'https://api.frankfurter.app';

// Allowlist des hôtes autorisés pour les appels de cours (complétée côté serveur
// par le CSP connect-src) : seuls ces domaines sont tolérés côté navigateur.
export const TAUX_API_ALLOWLIST = new Set(['api.frankfurter.app', 'data-api.ecb.europa.eu']);

export function assertUrlCoursAutorisee(url) {
  const host = new URL(url).hostname;
  if (!TAUX_API_ALLOWLIST.has(host)) {
    throw new Error(`hôte non autorisé pour les cours : ${host}`);
  }
  return url;
}

// Taux = nombre d'EUR pour 1 unité de devise (ex. USD -> ~0,86).
// Frankfurter renvoie le dernier cours publié <= date (jours non ouvrés BCE inclus).
export async function tauxEnLigne(devise, date, fetchImpl = fetch) {
  const d = String(devise || 'EUR').toUpperCase();
  if (d === 'EUR') return 1;
  const url = assertUrlCoursAutorisee(`${TAUX_API}/${date}?base=EUR&symbols=${encodeURIComponent(d)}`);
  const res = await fetchImpl(url);
  const body = await res.json();
  const rate = body && body.rates && body.rates[d]; // 1 EUR = rate unités de d
  if (!res.ok || !rate) throw new Error(`cours ${d} indisponible pour le ${date}`);
  return 1 / rate;
}

export function convertirEnEUR(montantDevise, devise, taux) {
  if (!devise || String(devise).toUpperCase() === 'EUR') return Number(montantDevise) || 0;
  return (Number(montantDevise) || 0) * taux;
}

// Applique la devise d'une facture importée (Factur-X `currency_code` / SuperPDP) :
// convertit chaque montant de ligne en EUR au taux de la date de facture et renseigne
// `devise` / `montant_devise` / `taux_change`. Hors ligne : `taux_change=null` et
// `taux_manquant=true` (saisie manuelle du taux obligatoire avant validation).
export async function appliquerDeviseLignes(lignes, { currency_code, issue_date } = {}, fetchImpl = fetch) {
  const devise = String(currency_code || 'EUR').toUpperCase();
  if (devise === 'EUR') {
    return lignes.map((l) => ({ ...l, devise: 'EUR', montant_devise: null, taux_change: null, taux_manquant: false }));
  }
  const date = issue_date || new Date().toISOString().slice(0, 10);
  let taux = null;
  try { taux = await tauxEnLigne(devise, date, fetchImpl); } catch (e) { taux = null; }
  return lignes.map((l) => {
    const montantDevise = Number(l.montant) || 0;
    return {
      ...l,
      devise,
      montant_devise: montantDevise,
      taux_change: taux,
      taux_manquant: !taux,
      montant: taux ? convertirEnEUR(montantDevise, devise, taux) : montantDevise,
    };
  });
}

function compteByNumero(comptes, num) {
  return comptes.find((c) => c.numero === num || String(c.numero || '').startsWith(num)) || null;
}

function journalOD(journaux) {
  return journaux.find((j) => String(j.code || '').toUpperCase() === 'OD') || null;
}

// Écarts de change LATENTS à la clôture (art. 321-5) : pour chaque compte auxiliaire
// (401/411) ayant un solde non nul sur des écritures en devise, réévaluation au cours
// de clôture. Retourne { ecarts, ecritures } — écritures OD en etat='brouillon' :
// écart > 0 -> gain latent 477 (crédit) ; écart < 0 -> perte latente 476 (débit).
export async function calculerEcartsCloture({ dateCloture, ecritures, comptes, journaux, fetchImpl = fetch }) {
  const parAux = new Map(); // compte_id -> { compte, devise -> { soldeEUR, soldeDevise } }
  for (const e of ecritures) {
    if (!e.devise || String(e.devise).toUpperCase() === 'EUR') continue;
    if (e.etat === 'erreur') continue;
    const aux = compteByNumero(comptes, '401') && String(e.compte_numero || '').startsWith('401')
      ? '401' : null;
    const c = comptes.find((x) => x.id === e.compte_id) || null;
    const numero = c ? String(c.numero || '') : '';
    if (!numero.startsWith('401') && !numero.startsWith('411')) continue;
    const key = `${e.compte_id}|${String(e.devise).toUpperCase()}`;
    if (!parAux.has(key)) parAux.set(key, { compte_id: e.compte_id, compte: c, devise: String(e.devise).toUpperCase(), soldeEUR: 0, soldeDevise: 0 });
    const g = parAux.get(key);
    g.soldeEUR += (Number(e.debit) || 0) - (Number(e.credit) || 0);
    g.soldeDevise += Number(e.montant_devise) || 0;
  }
  const ecarts = [];
  const ecrituresOut = [];
  const od = journalOD(journaux);
  let n = 0;
  for (const g of parAux.values()) {
    if (!g.soldeDevise || Math.abs(g.soldeEUR) < 0.005) continue; // soldé
    const tauxOrigine = g.soldeEUR / g.soldeDevise;
    const tauxCloture = await tauxEnLigne(g.devise, dateCloture, fetchImpl);
    const ecart = g.soldeDevise * (tauxCloture - tauxOrigine);
    if (Math.abs(ecart) < 0.005) continue;
    const gain = ecart > 0;
    const compteEcart = compteByNumero(comptes, gain ? '477' : '476');
    const montant = Math.abs(ecart);
    const libelle = `Écart de change latent ${g.devise} — clôture ${dateCloture}`;
    const base = { date: dateCloture, journal_id: od ? od.id : null, libelle, etat: 'brouillon', exercice_id: null, devise: g.devise, montant_devise: g.soldeDevise, taux_change: tauxCloture };
    ecrituresOut.push({ id: `ecart-${dateCloture}-${n++}`, ...base, compte_id: compteEcart ? compteEcart.id : null, debit: gain ? 0 : montant, credit: gain ? montant : 0 });
    ecrituresOut.push({ id: `ecart-${dateCloture}-${n++}`, ...base, compte_id: g.compte_id, debit: gain ? montant : 0, credit: gain ? 0 : montant });
    ecarts.push({ compte_id: g.compte_id, devise: g.devise, soldeDevise: g.soldeDevise, tauxOrigine, tauxCloture, ecart, gain });
  }
  return { ecarts, ecritures: ecrituresOut };
}

// Écart de change RÉALISÉ au lettrage du paiement (art. 322-1, comptes 666/767) :
// date de règlement = date de l'écriture de paiement lettrée ; taux du jour de
// règlement récupéré en ligne (BCE). Paiement en plusieurs fois : `soldeDevise` est
// la SEULE part soldée à ce paiement (FIFO / taux moyen pondéré côté appelant).
// ecart > 0 -> gain 767 (crédit) ; ecart < 0 -> perte 666 (débit). Écriture OD brouillon.
export async function calculerEcartReglement({ soldeDevise, devise, tauxOrigine, dateReglement, compteAuxId, comptes, journaux, fetchImpl = fetch }) {
  const tauxReglement = await tauxEnLigne(devise, dateReglement, fetchImpl);
  const ecart = (Number(soldeDevise) || 0) * (tauxReglement - tauxOrigine);
  if (Math.abs(ecart) < 0.005) return { ecarts: [], ecritures: [], ecart: 0, tauxReglement };
  const gain = ecart > 0;
  const compteEcart = compteByNumero(comptes, gain ? '767' : '666');
  const od = journalOD(journaux);
  const montant = Math.abs(ecart);
  const libelle = `Écart de change réalisé ${String(devise).toUpperCase()} — règlement ${dateReglement}`;
  const base = { date: dateReglement, journal_id: od ? od.id : null, libelle, etat: 'brouillon', exercice_id: null, devise: String(devise).toUpperCase(), montant_devise: Number(soldeDevise) || 0, taux_change: tauxReglement };
  const ecritures = [
    { id: `regl-${dateReglement}-a`, ...base, compte_id: compteEcart ? compteEcart.id : null, debit: gain ? 0 : montant, credit: gain ? montant : 0 },
    { id: `regl-${dateReglement}-b`, ...base, compte_id: compteAuxId, debit: gain ? montant : 0, credit: gain ? 0 : montant },
  ];
  return { ecritures, ecart, tauxReglement };
}
