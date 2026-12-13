"""Post-traitement LLM optionnel après OCR (BQ-7), deux modes sans API externe :

- mode "local" (par défaut si FLOW_LLM_MODEL est défini) : runtime llama.cpp embarqué
  (llama-cpp-python, import paresseux) + fichier modèle local (GGUF, ex. Qwen2.5-1.5B
  quantifié) — 100 % hors ligne, aucune donnée ne sort ;
- mode "endpoint" : FLOW_LLM_ENDPOINT (Ollama, etc.).

Un vrai modèle LLM ne tient pas dans un .py (ce sont des Go de poids) : il est chargé
depuis un fichier à côté du script.
"""

import json
import os
import urllib.request


class LlmUnavailable(Exception):
    pass


def _resolve_model_path(model_spec: str) -> str:
    """Chemin local, ou téléchargement des poids via huggingface_hub si c'est un repo HF."""
    if os.path.exists(model_spec):
        return model_spec
    if "/" in model_spec:  # repo Hugging Face, ex. Qwen/Qwen2.5-1.5B-Instruct-GGUF
        try:
            from huggingface_hub import hf_hub_download
        except ImportError as exc:
            raise LlmUnavailable(
                "Téléchargement des poids : pip install huggingface_hub"
            ) from exc
        filename = os.environ.get("FLOW_LLM_MODEL_FILE", "qwen2.5-1.5b-instruct-q4_k_m.gguf")
        return hf_hub_download(repo_id=model_spec, filename=filename)
    raise LlmUnavailable(
        "Modèle introuvable (définir FLOW_LLM_MODEL=/chemin/modele.gguf ou un repo HF "
        "type Qwen/Qwen2.5-1.5B-Instruct-GGUF)"
    )


def _refine_local(text: str) -> str:
    model_spec = os.environ.get("FLOW_LLM_MODEL")
    if not model_spec:
        raise LlmUnavailable(
            "Modèle local non défini (FLOW_LLM_MODEL=/chemin/modele.gguf ou repo HF)"
        )
    model_path = _resolve_model_path(model_spec)
    try:
        from llama_cpp import Llama
    except ImportError as exc:
        raise LlmUnavailable(
            "Runtime local non installé : pip install llama-cpp-python"
        ) from exc
    llm = Llama(model_path=model_path, verbose=False)
    out = llm(PROMPT + text, max_tokens=2048, temperature=0)
    return out["choices"][0]["text"]


PROMPT = (
    "Voici le texte brut d'un relevé bancaire après OCR. Extrais CHAQUE ligne d'opération "
    "et réponds UNIQUEMENT un tableau JSON : [{\"date\": \"AAAA-MM-JJ\", \"libelle\": \"...\", "
    "\"montant\": nombre signé}]. Ne réponds rien d'autre que le JSON.\n\nTEXTE:\n"
)


def generate(prompt: str) -> str:
    """Appel brut au LLM (local embarqué ou endpoint) : renvoie le texte généré."""
    mode = os.environ.get("FLOW_LLM_MODE", "local" if os.environ.get("FLOW_LLM_MODEL") else "endpoint")
    if mode == "local":
        return _refine_local(prompt)
    endpoint = os.environ.get("FLOW_LLM_ENDPOINT")
    if not endpoint:
        raise LlmUnavailable("LLM non configuré (FLOW_LLM_ENDPOINT ou FLOW_LLM_MODEL)")
    payload = json.dumps({"prompt": prompt, "text": prompt}).encode("utf-8")
    req = urllib.request.Request(
        endpoint, data=payload, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    return body.get("response") or body.get("text") or ""


def refine_with_llm(text: str, type_document: str = "") -> list[dict]:
    prompt = PROMPT + (f"\nType de document : {type_document}.\n" if type_document else "") + text
    raw = generate(prompt)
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
