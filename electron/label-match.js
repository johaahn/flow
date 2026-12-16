// Matching libellé -> compte côté local (Electron) : même algorithme que
// app/releve.py (match exact sur label_norm, puis flou par tokens).

export const SEUIL_FLOU = 0.5;

const STOPWORDS = new Set([
  'le', 'la', 'les', 'de', 'du', 'des', 'et', 'en', 'au', 'aux', 'un', 'une',
  'a', 'l', 'd', 's', 'n', 'no', 'www', 'http', 'https', 'com', 'fr',
  'carte', 'paiement', 'prelevement', 'virement', 'achat', 'vir',
]);

export function labelNorm(s) {
  return (s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function labelTokens(s) {
  return labelNorm(s || '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\d+/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !STOPWORDS.has(t));
}

export function similariteTokens(a, b) {
  if (!a.length || !b.length) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  const inter = [...setA].filter((t) => setB.has(t)).length;
  const jaccard = inter / (setA.size + setB.size - inter);
  const sa = [...setA].sort().join(' ');
  const sb = [...setB].sort().join(' ');
  let i = 0; let j = 0; let matches = 0;
  while (i < sa.length && j < sb.length) {
    if (sa[i] === sb[j]) { matches++; i++; j++; } else if (sa[i] < sb[j]) i++; else j++;
  }
  const ratio = sa.length + sb.length ? (2 * matches) / (sa.length + sb.length) : 0;
  return Math.max(jaccard, ratio);
}

// apprentissages : [{label_norm, compte_id, tiers_id?, nb}]
// Renvoie { compte_id, confiance, match: 'exact' | 'flou' | null, tiers_id? }.
export function proposerCompte(apprentissages, label) {
  const norm = labelNorm(label);
  const exact = (apprentissages || []).filter((a) => a.label_norm === norm);
  const totalExact = exact.reduce((s, a) => s + a.nb, 0);
  if (exact.length && totalExact) {
    exact.sort((a, b) => b.nb - a.nb);
    return { compte_id: exact[0].compte_id, confiance: Math.min(1, exact[0].nb / totalExact), match: 'exact', tiers_id: exact[0].tiers_id ?? null };
  }
  const tokens = labelTokens(label);
  if (tokens.length) {
    const scores = new Map();
    let total = 0;
    for (const a of apprentissages || []) {
      const sim = similariteTokens(tokens, labelTokens(a.label_norm));
      if (sim < SEUIL_FLOU) continue;
      scores.set(a.compte_id, (scores.get(a.compte_id) || 0) + a.nb * sim);
      total += a.nb;
    }
    if (scores.size) {
      const [compteId, score] = [...scores.entries()].sort((x, y) => y[1] - x[1])[0];
      const best = (apprentissages || []).filter((a) => a.compte_id === compteId).sort((a, b) => b.nb - a.nb)[0];
      return { compte_id: compteId, confiance: total ? Math.min(1, score / total) : 0, match: 'flou', tiers_id: best?.tiers_id ?? null };
    }
  }
  return { compte_id: null, confiance: 0, match: null, tiers_id: null };
}
