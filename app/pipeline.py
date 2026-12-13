"""Pipeline documents comptables (EF-19) : OCR -> LLM agentique (tools) -> brouillons.

Le LLM pilote via des tools JSON :
- ocr_pdf(nom_fichier) : OCR d'un document (couche texte puis PaddleOCR hors ligne) ;
- proposer_compte(label) : interroge l'apprentissage (validations passées du client).
Boucle agent : appel tool -> exécution serveur -> résultat réinjecté, jusqu'à la
réponse finale {"lignes": [{date, libelle, montant, compte_id?}]}.
"""

import json
import sqlite3

from app import llm, ocr, releve

TOOLS_DESC = (
    "Tools disponibles (réponds en JSON) :\n"
    '  {"tool": "ocr_pdf", "fichier": "<nom>"} -> texte OCR du document\n'
    '  {"tool": "proposer_compte", "label": "<libellé>"} -> {"compte_id": ..., "confiance": ...} '
    "(apprentissage des validations passées du client)\n"
    'Réponse finale quand tu as tout : {"lignes": [{"date": "AAAA-MM-JJ", "libelle": "...", "montant": 0.0}]}\n'
)


def _extract_json(raw: str) -> dict | None:
    try:
        start = raw.find("{")
        end = raw.rfind("}")
        if start == -1 or end == -1:
            return None
        return json.loads(raw[start : end + 1])
    except (ValueError, json.JSONDecodeError):
        return None


def run_llm_agent(conn: sqlite3.Connection, fichier: str, texte: str, type_document: str = "") -> list[dict]:
    """Boucle agent LLM avec tools. Repli regex si le LLM est indisponible."""
    prompt = (
        f"Document comptable '{fichier}'. Texte déjà extrait (OCR) :\n{texte}\n\n"
        + (f"Type de document indiqué par l'opérateur : {type_document}.\n" if type_document else "")
        + TOOLS_DESC
        + "Commence."
    )
    try:
        for _ in range(8):
            raw = llm.generate(prompt)
            msg = _extract_json(raw)
            if msg is None:
                break
            tool = msg.get("tool")
            if tool == "ocr_pdf":
                res = ocr.extract_text_from_pdf(_fichiers_cache.get(msg.get("fichier", ""), b""))
                prompt += f"\n[tool ocr_pdf] texte={res[:2000]}\n"
                continue
            if tool == "proposer_compte":
                cid, conf = releve.proposer_compte(conn, str(msg.get("label", "")))
                prompt += f"\n[tool proposer_compte] compte_id={cid} confiance={conf}\n"
                continue
            if "lignes" in msg:
                return msg["lignes"]
    except llm.LlmUnavailable:
        pass
    return releve.parse_releve(texte)


_fichiers_cache: dict[str, bytes] = {}


def run_pipeline(conn: sqlite3.Connection, fichiers: list[tuple[str, bytes]], type_document: str = "") -> list[dict]:
    """Pipeline complet : pour chaque fichier, OCR puis LLM agent -> lignes proposées."""
    out = []
    _fichiers_cache.clear()
    for nom, data in fichiers:
        _fichiers_cache[nom] = data
        texte = ocr.extract_text_from_pdf(data)
        lignes = run_llm_agent(conn, nom, texte, type_document)
        if not lignes:
            lignes = releve.parse_releve(texte)
        for ln in lignes:
            libelle = str(ln.get("libelle", ""))
            compte_id, confiance = releve.proposer_compte(conn, libelle)
            conn.execute(
                """INSERT INTO releve_lignes (source, date, libelle, montant, compte_id, confiance)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    nom,
                    str(ln.get("date", "")),
                    libelle,
                    float(ln.get("montant", 0)),
                    ln.get("compte_id") or compte_id,
                    confiance,
                ),
            )
            out.append(
                {
                    "source": nom,
                    "id": conn.execute("SELECT last_insert_rowid()").fetchone()[0],
                    "date": str(ln.get("date", "")),
                    "libelle": libelle,
                    "montant": float(ln.get("montant", 0)),
                    "compte_id": ln.get("compte_id") or compte_id,
                    "confiance": confiance,
                }
            )
    return out
