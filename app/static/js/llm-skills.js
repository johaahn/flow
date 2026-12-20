// EF-53 : skills (consignes) du LLM comptable + schéma JSON des propositions d'actions.
// Le LLM agit comme un comptable : à partir d'une pièce, il propose une LISTE
// D'ACTIONS (avec preuves extraites de la pièce) que l'expert valide ensuite.

export const ACTIONS_SCHEMA = `Objet JSON attendu, sans texte autour :
{
  "date_retenue": "AAAA-MM-JJ",            // date de la pièce retenue
  "actions": [
    { "op": "insert_tiers", "data": { "type": "fournisseur|client", "nom": "", "siret": "", "siren": "",
        "tva_intra": "", "adresse": {"ligne1":"","ligne2":"","cp":"","ville":"","pays":"FR"},
        "email": "", "tel": "", "compte_aux": "401...", "iban": "" },
      "justification": "...", "preuve": {"extrait": "...", "page": 1}, "depend_de": [] },
    { "op": "update_tiers", "data": { "tiers_id": 0, ...champs_modifiés },
      "justification": "...", "preuve": {...}, "depend_de": [] },
    { "op": "insert_compte", "data": { "numero": "6...", "libelle": "..." }, ... },
    { "op": "insert_ecriture", "data": { "date": "AAAA-MM-JJ", "journal": "AC|VE|BQ|OD",
        "compte_id": 0, "compte": "606...", "tiers_id": 0, "libelle": "",
        "debit": 0.0, "credit": 0.0, "piece_ref": "<nom du fichier>", "document_id": 0 },
      "justification": "...", "preuve": {...}, "depend_de": ["<id action tiers/compte créée>"] }
  ]
}`;

export const SKILLS = [
  "Une facture d'achat = un groupe : charge (6xx/2xx) au débit, TVA déductible (44566x) au débit, fournisseur (401xxx) au crédit du TTC.",
  "Une note de frais = 6xx + TVA (4456x) au débit, remboursement du salarié/gérant (421 ou 455) au crédit.",
  "Un relevé bancaire = UNE écriture par ligne de transaction.",
  "PieceRef = nom du fichier PDF ; dates au format AAAA-MM-JJ ; montants en décimal (point).",
  "N'invente jamais un SIRET, un montant ou une date illisible : produis une action avec op 'insert_ecriture' et data incomplet + justification, ou signale l'erreur.",
  "Propose insert_tiers / update_tiers / insert_compte AVANT les écritures qui en dépendent, et référence-les dans depend_de.",
  "insert_tiers / update_tiers doivent contenir TOUS les champs légaux lus sur la pièce (nom, SIRET, SIREN, TVA intra, adresse complète, email, téléphone, IBAN, compte auxiliaire).",
  "Si le tiers existe déjà dans l'historique avec des informations différentes, produis update_tiers avec uniquement les champs modifiés.",
  "Chaque action porte une justification lisible par l'expert et une preuve (extrait brut de la pièce + page).",
  "Le filtrage de l'historique (dates) est fait par le harness, pas par toi : lis les écritures fournies telles quelles.",
];

export function buildSystemPrompt({ type_document = '', avecHistorique = false } = {}) {
  return [
    "Tu es un comptable expert français. À partir d'une pièce (image + texte OCR), tu produis une proposition d'actions comptables.",
    `Type de document : ${type_document || 'inconnu'}.`,
    avecHistorique
      ? "Un historique d'écritures du même exercice (dates >= date de la pièce) est fourni : inspire-t-en pour les comptes et tiers habituels."
      : "Aucun historique n'est fourni : appuie-toi uniquement sur la pièce.",
    "Consignes (skills) :",
    ...SKILLS.map((s) => `- ${s}`),
    "Schéma de sortie :",
    ACTIONS_SCHEMA,
  ].join('\n');
}
