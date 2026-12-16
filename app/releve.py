"""Module dédié au relevé bancaire : parsing des lignes, apprentissage
(libellé normalisé -> compte) et proposition probabiliste de compte."""

import difflib
import re
import sqlite3
import unicodedata

#ligne de relevé : 15/03/2026 LIBELLE DU PAIEMENT -1 240,00 EUR
LIGNE_RE = re.compile(
    r"(\d{2})[./](\d{2})[./](\d{4})\s+(.+?)\s+(-)?([\d\s]+),(\d{2})\s*(?:EUR)?\s*$",
    re.M,
)

# Seuil de similarité au-delà duquel un libellé appris est considéré comme proche.
SEUIL_FLOU = 0.5

# Mots vides retirés des tokens de matching (articles + termes bancaires génériques).
STOPWORDS = frozenset({
    "le", "la", "les", "de", "du", "des", "et", "en", "au", "aux", "un", "une",
    "a", "l", "d", "s", "n", "no", "www", "http", "https", "com", "fr",
    "carte", "paiement", "prelevement", "virement", "achat", "vir",
})


def label_norm(s: str) -> str:
    return (
        unicodedata.normalize("NFKD", s or "")
        .encode("ascii", "ignore")
        .decode()
        .lower()
        .strip()
    )


def label_tokens(s: str) -> frozenset:
    """Tokens de matching : normalisé, sans chiffres ni ponctuation, sans stop-words.

    « PAIEMENT CARTE 12/03 AMAZON.FR » -> {"amazon"} ; « FACTURE AMAZON » -> {"facture", "amazon"}.
    """
    brut = re.sub(r"[^a-z0-9\s]", " ", label_norm(s))
    brut = re.sub(r"\d+", " ", brut)
    return frozenset(t for t in brut.split() if t and t not in STOPWORDS)


def similarite_tokens(a: frozenset, b: frozenset) -> float:
    """Similarité entre deux ensembles de tokens : max(Jaccard, ratio difflib sur tokens triés)."""
    if not a or not b:
        return 0.0
    jaccard = len(a & b) / len(a | b)
    ratio = difflib.SequenceMatcher(None, " ".join(sorted(a)), " ".join(sorted(b))).ratio()
    return max(jaccard, ratio)


def parse_releve(text: str) -> list[dict]:
    lignes = []
    for m in LIGNE_RE.finditer(text):
        d, mo, y = m.group(1), m.group(2), m.group(3)
        montant = float(m.group(6).replace(" ", "") + "." + m.group(7))
        if m.group(5) == "-":
            montant = -montant
        lignes.append(
            {"date": f"{y}-{mo}-{d}", "libelle": m.group(4).strip(), "montant": montant}
        )
    return lignes


def parse_releve_auto(text: str, type_document: str = "") -> list[dict]:
    """Regex d'abord (déterministe) ; si le texte OCR est trop bruité, raffinage par LLM (BQ-7)."""
    lignes = parse_releve(text)
    if lignes:
        return lignes
    from app.llm import LlmUnavailable, refine_with_llm

    try:
        return refine_with_llm(text, type_document)
    except LlmUnavailable:
        return []


def proposer_compte(conn: sqlite3.Connection, label: str) -> tuple[int | None, float]:
    """Compte proposé le plus vraisemblable pour un libellé, avec sa confiance (0..1).

    Apprentissage : fréquence des validations passées pour ce libellé normalisé
    (match exact), sinon correspondance floue par tokens (Jaccard / difflib) sur les
    libellés appris — gère les permutations, chiffres et ponctuation.
    """
    norm = label_norm(label)
    row = conn.execute(
        """SELECT compte_id, nb,
                  (SELECT SUM(nb) FROM apprentissage a2 WHERE a2.label_norm = a.label_norm) AS total
           FROM apprentissage a WHERE label_norm = ? ORDER BY nb DESC, updated_at DESC LIMIT 1""",
        (norm,),
    ).fetchone()
    if row and row[2]:
        return row[0], min(1.0, row[1] / row[2])
    # Correspondance floue par tokens : score(compte) = somme des nb x similarité
    # sur les libellés appris dont la similarité atteint le seuil.
    tokens = label_tokens(label)
    if not tokens:
        return None, 0.0
    scores: dict[int, float] = {}
    total = 0.0
    for label_norm_b, compte_id, nb in conn.execute(
        "SELECT label_norm, compte_id, nb FROM apprentissage"
    ):
        sim = similarite_tokens(tokens, label_tokens(label_norm_b))
        if sim < SEUIL_FLOU:
            continue
        scores[compte_id] = scores.get(compte_id, 0.0) + nb * sim
        total += nb
    if not scores:
        return None, 0.0
    best = max(scores.items(), key=lambda kv: kv[1])
    return best[0], min(1.0, best[1] / total)


def enregistrer_apprentissage(conn: sqlite3.Connection, label: str, compte_id: int) -> None:
    norm = label_norm(label)
    conn.execute(
        """INSERT INTO apprentissage (label_norm, compte_id, nb) VALUES (?, ?, 1)
           ON CONFLICT(label_norm, compte_id)
           DO UPDATE SET nb = nb + 1, updated_at = datetime('now')""",
        (norm, compte_id),
    )
