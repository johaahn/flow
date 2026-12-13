"""Post-traitement LLM optionnel après OCR (BQ-7).

Le parsing regex (`app/releve.py`) reste la voie principale. Si le texte OCR est trop
bruité, un appel LLM (endpoint configurable via FLOW_LLM_ENDPOINT — API compatible Ollama
`/api/generate` ou tout endpoint acceptant {prompt, text} en JSON) extrait les lignes
structurées. Sans configuration, le LLM est indisponible et le regex suffit.
"""

import json
import os
import urllib.request


class LlmUnavailable(Exception):
    pass


PROMPT = (
    "Voici le texte brut d'un relevé bancaire après OCR. Extrais CHAQUE ligne d'opération "
    "et réponds UNIQUEMENT un tableau JSON : [{\"date\": \"AAAA-MM-JJ\", \"libelle\": \"...\", "
    "\"montant\": nombre signé}]. Ne réponds rien d'autre que le JSON.\n\nTEXTE:\n"
)


def refine_with_llm(text: str) -> list[dict]:
    endpoint = os.environ.get("FLOW_LLM_ENDPOINT")
    if not endpoint:
        raise LlmUnavailable("LLM non configuré (variable FLOW_LLM_ENDPOINT)")
    payload = json.dumps({"prompt": PROMPT + text, "text": text}).encode("utf-8")
    req = urllib.request.Request(
        endpoint, data=payload, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    raw = body.get("response") or body.get("text") or ""
    start = raw.find("[")
    end = raw.rfind("]")
    if start == -1 or end == -1:
        raise LlmUnavailable("Réponse LLM non parsable (pas de tableau JSON)")
    lignes = json.loads(raw[start : end + 1])
    return [
        {
            "date": str(l.get("date", "")),
            "libelle": str(l.get("libelle", "")),
            "montant": float(l.get("montant", 0)),
        }
        for l in lignes
        if l.get("date") and l.get("libelle")
    ]
