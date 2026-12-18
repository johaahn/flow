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

// Remplit les cases d'une spec [id]-[millesime].json depuis les écritures.
export function fillCases(spec, ecritures, comptes) {
  const balance = balanceParCompte(ecritures, comptes);
  const out = {};
  for (const c of spec.cases || []) {
    if (c.source) out[c.code] = String(evalSource(c.source, balance));
  }
  return out;
}
