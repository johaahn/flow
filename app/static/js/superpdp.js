// Connecteur SuperPDP (EF-34) — 100 % côté client, zéro connaissance serveur.
// L'app JS appelle directement l'API SuperPDP (https://api.superpdp.tech, OAuth2
// client_credentials,Bearer) avec des credentials saisis localement et stockés
// dans IndexedDB (chiffrés dans le blob de synchro) : rien ne transite par le Flask.
// Les factures récupérées (achat = inbound, vente = outbound) deviennent des lignes
// proposées (releve_lignes) rattachées à une session d'import (source 'api_facture').

import { getAll, put } from './db-local.js';
import { appliquerDeviseLignes } from './devises.js';
import { labelNorm } from './documents-store.js';
import { creerTiers, rechercherTiers } from './tiers.js';
import { creerSession, proposerCompteEtTiers, recalculerReleveMensuel } from './imports.js';
import { ajouterDocument } from './documents-store.js';
import { refuserLettragesDuGroupe } from './lettrages.js';

export const SUPERPDP_DEFAULT_BASE = 'https://api.superpdp.tech';
export const CONFIG_ID = 'superpdp';

// --- Configuration (credentials locaux, jamais envoyés au serveur Flow) ---

export async function getConfig() {
  const tous = await getAll('connecteurs');
  return tous.find((c) => c.id === CONFIG_ID) || null;
}

// EF-51 : deux modes — 'own' (identifiants fournis, défaut, rétrocompatible) ou
// 'flow' (provisionnement par l'app master de Flow : seuls les tokens reçus sont
// stockés ici, chiffrés dans le blob de synchro ; aucun secret requis).
export async function saveConfig({ base_url, client_id, client_secret, mode = 'own', tokens, app_client_id }) {
  if (mode === 'flow') {
    if (!tokens || !tokens.access_token) {
      return { error: 'tokens.access_token requis en mode flow' };
    }
    await put('connecteurs', {
      id: CONFIG_ID,
      mode: 'flow',
      base_url: (base_url || SUPERPDP_DEFAULT_BASE).replace(/\/+$/, ''),
      tokens,
      app_client_id: app_client_id || '',
      updated_at: new Date().toISOString(),
    });
    return { ok: true };
  }
  if (!base_url || !client_id || !client_secret) {
    return { error: 'base_url, client_id et client_secret sont requis' };
  }
  await put('connecteurs', {
    id: CONFIG_ID,
    mode: 'own',
    base_url: base_url.replace(/\/+$/, ''),
    client_id,
    client_secret,
    updated_at: new Date().toISOString(),
  });
  return { ok: true };
}

// --- API SuperPDP (fetch injectable pour les tests) ---

// EF-51 V-CONN-2 : mode 'flow' -> access_token en cache tant que valide, sinon
// renouvellement par grant refresh_token avec rotation persistée (store chiffré).
export async function getToken(cfg, fetchImpl = fetch) {
  if (cfg.mode === 'flow') {
    const t = cfg.tokens || {};
    if (t.access_token && Date.now() < (t.expires_at || 0) - 60e3) return t.access_token;
    const res = await fetchImpl(`${cfg.base_url}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: t.refresh_token || '',
        client_id: cfg.app_client_id || cfg.client_id || '',
      }),
    });
    const body = await res.json();
    if (!res.ok || !body.access_token) {
      throw new Error(body.error || `Échec renouvellement SuperPDP (${res.status})`);
    }
    cfg.tokens = {
      access_token: body.access_token,
      refresh_token: body.refresh_token || t.refresh_token,
      expires_at: Date.now() + (body.expires_in || 3600) * 1000,
    };
    await put('connecteurs', cfg);
    return cfg.tokens.access_token;
  }
  const res = await fetchImpl(`${cfg.base_url}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: cfg.client_id,
      client_secret: cfg.client_secret,
    }),
  });
  const body = await res.json();
  if (!res.ok || !body.access_token) {
    throw new Error(body.error || `Échec authentification SuperPDP (${res.status})`);
  }
  return body.access_token;
}

// Liste paginée : GET /v1.beta/invoices?direction=...&starting_after_id=...
export async function listerFactures(cfg, token, { direction = null, starting_after_id = null } = {}, fetchImpl = fetch) {
  const params = new URLSearchParams();
  if (direction) params.set('direction', direction);
  if (starting_after_id) params.set('starting_after_id', String(starting_after_id));
  const res = await fetchImpl(`${cfg.base_url}/v1.beta/invoices?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `SuperPDP /invoices en erreur (${res.status})`);
  return body; // { data: [...], has_after: bool }
}

// Statut côté SuperPDP d'une facture (cycle de vie PDP : received, validated, paid…).
export async function statutFacture(cfg, token, externeId, fetchImpl = fetch) {
  const res = await fetchImpl(`${cfg.base_url}/v1.beta/invoices/${encodeURIComponent(externeId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `SuperPDP /invoices/${externeId} en erreur (${res.status})`);
  return body.status || null;
}

// Lecture seule côté SuperPDP : Flow ne pousse JAMAIS de statut vers la plateforme.
// En revanche la compta s'adapte aux changements d'état lus : une facture refusée
// ou rejetée (fr:210 / fr:213) passe ses lignes en 'erreur' et ses écritures en
// etat='erreur' (elles sortent des traitements, EF-30) jusqu'à décision de l'opérateur.
export const STATUTS_PDP_REFUS = ['fr:210', 'fr:213', 'refused', 'rejected'];
export const STATUTS_PDP_PAYEE = ['fr:212', 'paid'];

export function actionStatutPDP(status) {
  const s = String(status || '').toLowerCase();
  if (STATUTS_PDP_REFUS.some((c) => s === c || s.includes(c))) return 'refusee';
  if (STATUTS_PDP_PAYEE.some((c) => s === c || s.includes(c))) return 'payee';
  return null;
}

// Rafraîchit le statut PDP de toutes les lignes importées via SuperPDP et
// répercute un refus/rejet sur la compta (lignes + écritures du groupe -> erreur).
export async function rafraichirStatutsPDP(cfg, fetchImpl = fetch) {
  const token = await getToken(cfg, fetchImpl);
  const lignes = await getAll('releve_lignes');
  const ecritures = await getAll('ecritures');
  let nb = 0;
  const groupesRefuses = new Set();
  for (const l of lignes) {
    const src = String(l.source || '');
    if (!src.startsWith('superpdp:')) continue;
    const externeId = src.slice('superpdp:'.length);
    try {
      const statut = await statutFacture(cfg, token, externeId, fetchImpl);
      const action = actionStatutPDP(statut);
      const ancien = l.statut_pdp;
      l.statut_pdp = statut;
      l.statut_pdp_at = new Date().toISOString();
      if (action === 'refusee' && ancien !== statut) {
        // Facture refusée/rejetée côté PDP : la compta s'adapte -> groupe en erreur
        const groupe = l.groupe_id;
        for (const x of lignes) {
          if (groupe && x.groupe_id === groupe) { x.statut = 'erreur'; await put('releve_lignes', x); }
        }
        for (const e of ecritures) {
          if (groupe && e.groupe_id === groupe && e.etat !== 'erreur') {
            e.etat = 'erreur';
            await put('ecritures', e);
          }
        }
        if (groupe) {
          groupesRefuses.add(groupe);
          await refuserLettragesDuGroupe(groupe); // EF-42 : lettrages du groupe refusés
        }
      }
      await put('releve_lignes', l);
      nb++;
    } catch (e) { /* statut indisponible : on garde l'ancien */ }
  }
  return { nb, nbRefusees: groupesRefuses.size };
}

// Récupère toutes les factures d'une direction (pagination has_after / starting_after_id).
export async function recupererToutesFactures(cfg, direction, fetchImpl = fetch) {
  const token = await getToken(cfg, fetchImpl);
  const out = [];
  let after = null;
  for (;;) {
    const page = await listerFactures(cfg, token, { direction, starting_after_id: after }, fetchImpl);
    const items = page.data || page.invoices || [];
    out.push(...items);
    if (!page.has_after || items.length === 0) break;
    after = items[items.length - 1].id;
  }
  return out;
}

// --- Mapping facture SuperPDP -> ligne proposée (achat/vente) ---

export function directionVersTypeDoc(direction) {
  return direction === 'outbound' ? 'facture_vente' : 'facture_achat';
}

// --- TVA intracommunautaire (EF-41) ---

export const PAYS_UE = ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','DE','EL','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE'];

// Vrai si la contrepartie est UE hors France (n° TVA type 'DE…' ou code pays UE != FR).
export function estIntracom(vat, pays = '') {
  const v = String(vat || '').toUpperCase();
  const prefix = v.slice(0, 2);
  if (/^[A-Z]{2}/.test(prefix) && prefix !== 'FR') return PAYS_UE.includes(prefix);
  const p = String(pays || '').toUpperCase().slice(0, 2);
  return p !== 'FR' && PAYS_UE.includes(p);
}

export function factureVersLigne(inv, typeDoc) {
  const dir = typeDoc === 'facture_vente' ? 'outbound' : (inv.direction || 'inbound');
  const contrepartie = (dir === 'outbound' ? inv.buyer : inv.seller) || inv.counterparty || {};
  const total = inv.total_amount ?? inv.total?.amount ?? inv.amount ?? inv.total_ttc ?? 0;
  return {
    externe_id: String(inv.id),
    date: String(inv.issue_date || inv.date || '').slice(0, 10),
    libelle: inv.number || inv.document_number || `Facture ${contrepartie.name || contrepartie.siret || inv.id}`,
    montant: Number(total) || 0,
    contrepartie_nom: contrepartie.name || '',
    contrepartie_siret: contrepartie.siret || contrepartie.siren || contrepartie.vat_identifier || '',
    contrepartie_vat: contrepartie.vat_identifier || contrepartie.vat || '' || contrepartie.siret || '',
    donnees_json: inv,
    type_document: typeDoc,
  };
}

// --- Décomposition d'une facture en plusieurs écritures (IMP-7) ---
// Une facture = plusieurs lignes proposées : charge/produit HT, TVA (4456 achat /
// 4457 vente), tiers (fournisseur 401 / client 411). Les montants sont signés
// (débit > 0, crédit < 0) et la somme du groupe est nulle.

export function decomposerFacture(inv, typeDoc) {
  const lg = factureVersLigne(inv, typeDoc);
  const t = inv.totals || {};
  const gross = Number(inv.total_amount ?? inv.total?.amount ?? inv.amount ?? inv.total_ttc ?? t.gross ?? 0) || 0;
  const tax = Number(t.tax ?? inv.tax_amount ?? 0) || 0;
  const net = Number(t.net ?? inv.net_amount ?? (gross - tax)) || 0;
  const achat = typeDoc !== 'facture_vente'; // achat ET note_frais : charge/TVA au débit, tiers au crédit
  const signe = achat ? 1 : -1; // vente: inverse
  const compteTiers = typeDoc === 'facture_achat' ? '401' : typeDoc === 'facture_vente' ? '411' : '421'; // note_frais -> 421 (salarié), 455 via compte_aux
  // TVA intracommunautaire (achat UE) : autoliquidation 44552 (débit) / 4452 (crédit),
  // le fournisseur est soldé au HT (la TVA n'est pas payée au fournisseur UE).
  const intracom = achat && estIntracom(lg.contrepartie_vat, inv.seller?.country || inv.seller?.postal_address?.country_code || '');
  const lignes = [
    { role: achat ? 'charge' : 'produit', libelle: `${lg.libelle} — HT`, montant: signe * Math.abs(net), intracom },
    { role: 'tva', libelle: `${lg.libelle} — TVA`, montant: signe * Math.abs(tax), compte_numero: achat ? (intracom ? '44552' : '4456') : '4457', intracom },
    ...(achat && intracom && tax !== 0
      ? [{ role: 'tva_due', libelle: `${lg.libelle} — TVA due intracom.`, montant: -Math.abs(tax), compte_numero: '4452', intracom: true }]
      : []),
    { role: 'tiers', libelle: `${lg.libelle} — ${typeDoc === 'facture_vente' ? 'Client' : achat ? 'Fournisseur' : 'Remboursement'}`, montant: -signe * Math.abs(intracom ? net : gross), compte_numero: compteTiers, intracom },
  ];
  return lignes.filter((l) => l.montant !== 0 || l.role === 'tiers');
}

// --- Code commun de visualisation/traitement : une facture obtenue au format JSON
// produit toujours le même groupe de lignes proposées (HT + TVA + tiers), utilisé par
// SuperPDP (API) et par l'import manuel Facture-X (XML/PDF) -> tests minimisés.

export async function lignesDepuisFactureJson(inv, { typeDoc, source, groupeId, hash, sessionId, documentId = null, fetchImpl = fetch } = {}) {
  const comptes = await getAll('comptes');
  const compteByNumero = (num) => {
    const c = comptes.find((x) => x.numero === num || String(x.numero || '').startsWith(num));
    return c ? c.id : null;
  };
  const lg = factureVersLigne(inv, typeDoc);
  // Affectation au niveau du GROUPE (facture/note de frais) : une seule proposition
  // compte/tiers calculée depuis le contenu du document, appliquée à la ligne charge.
  const { tiers_id, compte_id, confiance } = await identifierTiersEtProposition(lg);
  const tiersList = await getAll('tiers');
  const tr = tiersList.find((x) => x.id === tiers_id);
  const lignes = [];
  for (const part of decomposerFacture(inv, typeDoc)) {
    let comptePart = part.role === 'charge' || part.role === 'produit' ? compte_id : compteByNumero(part.compte_numero);
    if (part.role === 'tiers' && tr && tr.compte_aux) {
      comptePart = compteByNumero(tr.compte_aux) || comptePart;
    }
    lignes.push({
      source, date: lg.date, libelle: part.libelle, montant: part.montant,
      role: part.role, compte_id: comptePart,
      confiance: part.role === 'charge' || part.role === 'produit' ? confiance : 0,
      tiers_id, statut: 'propose', ecriture_id: null, session_id: sessionId,
      type_document: typeDoc, donnees_json: JSON.stringify(inv),
      piece_hash: hash, groupe_id: groupeId, document_id: documentId,
      statut_pdp: inv.status || null, statut_pdp_at: inv.status ? new Date().toISOString() : null,
    });
  }
  // EF-41 DEV-3 : facture en devise -> conversion EUR au taux BCE de la date de facture
  // (montant devise + taux conservés sur la ligne ; fallback saisie manuelle si hors ligne)
  return appliquerDeviseLignes(lignes, { currency_code: inv.currency_code, issue_date: lg.date }, fetchImpl);
}

async function hashExterne(externeId) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`superpdp:${externeId}`));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Identifie/crée le tiers de la contrepartie (IMP-8) et propose compte+tiers (IMP-9).
async function identifierTiersEtProposition(lg) {
  let tiersId = null;
  const trouves = await rechercherTiers(lg.contrepartie_nom || lg.contrepartie_siret);
  if (trouves.length) {
    tiersId = trouves[0].id;
  } else if (lg.contrepartie_nom) {
    const type = lg.type_document === 'facture_achat' ? 'fournisseur' : 'client';
    const { tiers, error } = await creerTiers({ type, nom: lg.contrepartie_nom, siret: lg.contrepartie_siret });
    if (!error) tiersId = tiers.id;
  }
  const prop = await proposerCompteEtTiers(lg.donnees_json);
  return { tiers_id: prop.tiers_id ?? tiersId, compte_id: prop.compte_id, confiance: prop.confiance };
}

// Importe les factures d'une direction dans une session d'import + lignes proposées.
export async function importerFactures(cfg, direction, fetchImpl = fetch) {
  if (!cfg) return { error: 'Connecteur SuperPDP non configuré' };
  const typeDoc = directionVersTypeDoc(direction);
  const session = await creerSession({
    type_document: typeDoc,
    source: 'api_facture',
    reference: `superpdp:${direction}`,
  });
  const factures = await recupererToutesFactures(cfg, direction, fetchImpl);
  const lignes = await getAll('releve_lignes');
  const connus = new Set(lignes.map((l) => l.piece_hash).filter(Boolean));
  let nbImport = 0, nbDuplicata = 0;
  for (const inv of factures) {
    const lg = factureVersLigne(inv, typeDoc);
    const hash = await hashExterne(lg.externe_id);
    if (connus.has(hash)) { nbDuplicata++; continue; }
    const groupeId = `superpdp:${lg.externe_id}`;
    // Attache le document à la facture (JSON brut, ou Factur-X si dispo) -> écriture
    const { document } = await ajouterDocument({
      filename: `superpdp_${lg.externe_id}.json`,
      fournisseur: lg.contrepartie_nom,
      hash,
      contenu: new TextEncoder().encode(JSON.stringify(inv)),
    });
    // Code commun : facture JSON -> groupe de lignes HT + TVA + tiers (IMP-7)
    const parts = await lignesDepuisFactureJson(inv, {
      typeDoc, source: groupeId, groupeId, hash, sessionId: session.id, documentId: document.id, fetchImpl,
    });
    for (const part of parts) {
      await put('releve_lignes', {
        id: Date.now() + Math.floor(Math.random() * 1e6) + nbImport,
        ...part,
        created_at: new Date().toISOString(),
      });
      nbImport++;
    }
  }
  // IMP-2 : met à jour le compteur « reste à valider » du relevé mensuel de la session
  const releves = await getAll('releves_mensuels');
  const releve = releves.find((r) => r.session_id === session.id);
  if (releve) await recalculerReleveMensuel(releve.id);
  return { session, nb: nbImport, nbDuplicata, direction };
}
