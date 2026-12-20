"""Post-traitement LLM optionnel après OCR (BQ-7), trois modes :

- mode "local" (si FLOW_LLM_MODEL est défini) : runtime llama.cpp embarqué
  (llama-cpp-python, import paresseux) + fichier modèle local (GGUF) — 100 % hors
  ligne, aucune donnée ne sort ; pas de support image ;
- mode "endpoint" : FLOW_LLM_ENDPOINT (Ollama, etc.), texte uniquement ;
- mode "mistral" : API Mistral (clé MISTRAL_API_KEY) — chat completions, supporte
  les images (VLM, ex. pixtral-large-latest) pour l'entrée multimodale
  image + texte OCR. Sélection par FLOW_LLM_BACKEND=local|endpoint|mistral.

Un vrai modèle LLM ne tient pas dans un .py (ce sont des Go de poids) : il est chargé
depuis un fichier à côté du script.
"""

import json
import os
import urllib.error
import urllib.request


class LlmUnavailable(Exception):
    pass


MISTRAL_CHAT_URL = "https://api.mistral.ai/v1/chat/completions"


def _generate_mistral(prompt: str, images: list[str] | None = None, model: str | None = None) -> str:
    """Chat completions Mistral. `images` = data URIs base64 (image/png ou image/jpeg)."""
    key = os.environ.get("MISTRAL_API_KEY", "")
    if not key:
        raise LlmUnavailable("Backend LLM 'mistral' : définir MISTRAL_API_KEY")
    content: list[dict] = [{"type": "text", "text": prompt}]
    for uri in images or []:
        content.append({"type": "image_url", "image_url": {"url": uri}})
    if not model:
        model = (
            os.environ.get("FLOW_MISTRAL_VLM_MODEL", "pixtral-large-latest")
            if images
            else os.environ.get("FLOW_MISTRAL_LLM_MODEL", "mistral-large-latest")
        )
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": content}],
        "temperature": 0,
        "response_format": {"type": "json_object"},
    }
    req = urllib.request.Request(
        MISTRAL_CHAT_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise LlmUnavailable(f"API Mistral : HTTP {exc.code} {exc.read()[:200]!r}") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise LlmUnavailable(f"API Mistral injoignable : {exc}") from exc
    return body["choices"][0]["message"]["content"] or ""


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


def generate(prompt: str, images: list[str] | None = None) -> str:
    """Appel brut au LLM : renvoie le texte généré.

    `images` (data URIs base64) active l'entrée multimodale : seul le backend
    "mistral" (VLM) l'accepte ; les autres lèvent LlmUnavailable.
    """
    backend = os.environ.get("FLOW_LLM_BACKEND", "")
    if not backend:
        backend = "local" if os.environ.get("FLOW_LLM_MODEL") else "endpoint"
    if backend == "mistral":
        return _generate_mistral(prompt, images=images)
    if images:
        raise LlmUnavailable(
            "Entrée image multimodale : requiert FLOW_LLM_BACKEND=mistral (VLM Pixtral)"
        )
    mode = os.environ.get("FLOW_LLM_MODE", backend)
    if mode == "local":
        return _refine_local(prompt)
    endpoint = os.environ.get("FLOW_LLM_ENDPOINT")
    if not endpoint:
        raise LlmUnavailable("LLM non configuré (FLOW_LLM_BACKEND=mistral + MISTRAL_API_KEY, FLOW_LLM_ENDPOINT ou FLOW_LLM_MODEL)")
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
