// EF-49 — mapping écritures → balance → cases d'une liasse (V-TDC-16).
// Fonctions pures, testables en unité.

export function balanceParCompte(ecritures, comptes) {
  const byId = new Map((comptes || []).map((c) => [c.id, String(c.numero)]));
  const bal = new Map();
  for (const e of ecritures || []) {
    const num = byId.get(e.compte_id) || "?";
    const cur = bal.get(num) || { debit: 0, credit: 0 };
    cur.debit += Number(e.debit) || 0;
    cur.credit += Number(e.credit) || 0;
    bal.set(num, cur);
  }
  return bal;
}

function matchPrefix(numero, pattern) {
  if (pattern.endsWith("*")) return numero.startsWith(pattern.slice(0, -1));
  return numero === pattern;
}

// Évalue une règle `source` sur la balance : { comptes: "4457*" | ["70*","74*"], sens | op }
export function evalSource(source, balance) {
  const patterns = Array.isArray(source.comptes) ? source.comptes : [source.comptes];
  let total = 0;
  for (const [num, b] of balance) {
    if (!patterns.some((p) => p && matchPrefix(num, p))) continue;
    const solde = b.credit - b.debit; // solde créditeur positif
    if (source.sens === "credit") total += b.credit;
    else if (source.sens === "debit") total += b.debit;
    else if (source.op === "credit-debit") total += solde;
    else if (source.op === "debit-credit") total += -solde;
    else total += solde;
  }
  return Math.round(total); // arrondi à l'euro (règles fiscales)
}

// Remplit les cases d'une spec [id]-[millesime].json depuis les écritures + profil.
export function fillCases(spec, ecritures, comptes, profil = {}) {
  const balance = balanceParCompte(ecritures, comptes);
  const out = {};
  for (const c of spec.cases || []) {
    const s = c.source;
    if (!s || s.type === 'manuel' || s.type === 'option') continue; // libre/coché : saisi ou dérivé profil
    if (s.type === 'identite') { out[c.code] = String(profil[s.champ] ?? ''); continue; }
    if (s.type === 'total') {                            // somme d'autres cases (dérivé des balances)
      out[c.code] = String((s.cases || []).reduce((t, k) => t + (Number(out[k]) || 0), 0));
      continue;
    }
    if (s.type === 'resultat') {                         // résultat fiscal = classe 7 crédit − classe 6 débit
      let r = 0;
      for (const [num, b] of balance) {
        if (num.startsWith('7')) r += b.credit - b.debit;
        if (num.startsWith('6')) r -= b.debit - b.credit;
      }
      out[c.code] = String(Math.round(r));
      continue;
    }
    out[c.code] = String(evalSource(s, balance));
  }
  return out;
}

// Balance par tiers : solde du compte auxiliaire de chaque tiers, depuis les
// écritures (filtrées par tiers_id, ou par préfixe compte_aux à défaut).
export function balanceParTiers(ecritures, tiers, comptes) {
  const byId = new Map((comptes || []).map((c) => [c.id, String(c.numero)]));
  const parTiers = new Map(); // tiers_id -> { tiers, solde }
  for (const t of tiers || []) parTiers.set(t.id, { tiers: t, solde: 0 });
  for (const e of ecritures || []) {
    let tid = e.tiers_id;
    if (tid == null) {
      const num = byId.get(e.compte_id) || "";
      const t = (tiers || []).find((x) => x.compte_aux && num.startsWith(x.compte_aux));
      tid = t ? t.id : null;
    }
    if (tid == null || !parTiers.has(tid)) continue;
    const cur = parTiers.get(tid);
    cur.solde += (Number(e.debit) || 0) - (Number(e.credit) || 0); // solde débit auxiliaire
    parTiers.set(tid, cur);
  }
  return [...parTiers.values()].filter((x) => x.solde !== 0);
}

// Détail DAS2 : une entrée par bénéficiaire (écritures 421/422 par tiers).
export function das2Beneficiaires(ecritures, tiers, comptes) {
  return balanceParTiers(ecritures, tiers, comptes)
    .map(({ tiers, solde }) => ({ tiers_id: tiers.id, nom: tiers.nom, montant: Math.round(Math.abs(solde)) }));
}

// v2.93 — applique les saisies manuelles (et surcharges du mode avancé) sur les cases
// calculées. Retourne { cases, surcharges } : `surcharges` journalise toute case dont la
// valeur transmise diffère de la valeur auto (dernier recours, ex. bug logiciel).
export function applyOverrides(filled, saisies = {}) {
  const cases = { ...(filled || {}) };
  const surcharges = [];
  for (const [code, v] of Object.entries(saisies.cases || {})) {
    const auto = String(cases[code] ?? '');
    if (auto !== String(v)) {
      surcharges.push({ code, auto, saisie: String(v), date: saisies.date || null });
      cases[code] = String(v);
    }
  }
  return { cases, surcharges };
}

// v2.94 — comparatif N/N-1 : delta par case entre la liasse courante et le snapshot
// de l'exercice précédent. Retourne { code: { n, n1, delta, pct } }.
export function compareSnapshots(casesN = {}, casesN1 = {}) {
  const out = {};
  for (const code of new Set([...Object.keys(casesN), ...Object.keys(casesN1)])) {
    const n = Number(casesN[code]) || 0;
    const n1 = Number(casesN1[code]) || 0;
    const delta = n - n1;
    out[code] = { n, n1, delta, pct: n1 !== 0 ? Math.round((delta / Math.abs(n1)) * 100) : null };
  }
  return out;
}
