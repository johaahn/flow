"""Extraction de texte de PDF côté serveur (proxy zéro rétention).

Trois moteurs, choisis par `FLOW_OCR_BACKEND` (ou paramètre `backend`) :
1. `auto` (défaut) : couche texte du PDF (flux FlateDecode ou bruts, opérateurs
   Tj/TJ) — sans dépendance ; si aucun texte reconnu, repli PaddleOCR hors ligne ;
2. `paddle` : PaddleOCR **hors ligne** uniquement (self-hosted, optionnel :
   `pip install paddleocr pymupdf`) pour les PDF scannés ;
3. `mistral` : API Mistral OCR (`POST /v1/ocr`, clé `MISTRAL_API_KEY`) — gère
   PDF natifs et scannés, renvoie le markdown par page.
"""

import base64
import json
import os
import re
import urllib.error
import urllib.request
import zlib


class OcrEngineUnavailable(Exception):
    pass


MISTRAL_OCR_URL = "https://api.mistral.ai/v1/ocr"


def extract_text_mistral(data: bytes, model: str | None = None, api_key: str | None = None) -> str:
    """OCR via l'API Mistral OCR (clé MISTRAL_API_KEY). Aucune donnée n'est conservée côté Mistral."""
    key = api_key or os.environ.get("MISTRAL_API_KEY", "")
    if not key:
        raise OcrEngineUnavailable("Backend OCR 'mistral' : définir MISTRAL_API_KEY")
    b64 = base64.b64encode(data).decode("ascii")
    payload = {
        "model": model or os.environ.get("FLOW_MISTRAL_OCR_MODEL", "mistral-ocr-latest"),
        "document": {"type": "document_url", "document_url": f"data:application/pdf;base64,{b64}"},
    }
    req = urllib.request.Request(
        MISTRAL_OCR_URL,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raise OcrEngineUnavailable(f"API Mistral OCR : HTTP {exc.code} {exc.read()[:200]!r}") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise OcrEngineUnavailable(f"API Mistral OCR injoignable : {exc}") from exc
    pages = body.get("pages") or []
    return "\n\n".join(p.get("markdown", "") for p in pages)


def _ocr_paddle_pdf(data: bytes) -> str:
    """OCR hors ligne d'un PDF scanné via PaddleOCR + pymupdf (imports paresseux)."""
    try:
        import fitz  # pymupdf
        from paddleocr import PaddleOCR
    except ImportError as exc:
        raise OcrEngineUnavailable(
            "Moteur OCR hors ligne non installé : pip install paddleocr pymupdf"
        ) from exc
    engine = PaddleOCR(lang="fr", use_angle_cls=False, show_log=False)
    doc = fitz.open(stream=data, filetype="pdf")
    texts = []
    for page in doc:
        pix = page.get_pixmap(dpi=200)
        result = engine.predict(pix.tobytes("png")) if hasattr(engine, "predict") else engine.ocr(pix.tobytes("png"), cls=False)
        for page_res in result or []:
            for line in page_res or []:
                texts.append(line[1][0])
    return "\n".join(texts)


def needs_ocr(text: str) -> bool:
    """True si le texte extrait ne contient aucune ligne de relevé reconnue."""
    from app.releve import parse_releve

    return len(parse_releve(text)) == 0

_ESCAPES = {ord("n"): 10, ord("r"): 13, ord("t"): 9, ord("("): 40, ord(")"): 41, ord("\\"): 92}


def _decode_pdf_string(s: bytes) -> str:
    out = bytearray()
    i = 0
    while i < len(s):
        c = s[i]
        if c == 0x5C and i + 1 < len(s):
            n = s[i + 1]
            if n in _ESCAPES:
                out.append(_ESCAPES[n])
                i += 2
            elif 48 <= n <= 55:
                j = i + 1
                digits = bytearray()
                while j < len(s) and len(digits) < 3 and 48 <= s[j] <= 55:
                    digits.append(s[j])
                    j += 1
                out.append(int(bytes(digits), 8) & 0xFF)
                i = j
            else:
                out.append(n)
                i += 2
        else:
            out.append(c)
            i += 1
    return out.decode("latin-1", errors="replace")


def _extract_text_layer(data: bytes) -> str:
    texts = []
    for m in re.finditer(rb"stream\r?\n(.*?)endstream", data, re.S):
        raw = m.group(1)
        try:
            content = zlib.decompress(raw)
        except Exception:
            content = raw
        for tm in re.finditer(rb"\((?:[^()\\]|\\.)*\)\s*Tj", content):
            s = tm.group(0)
            texts.append(_decode_pdf_string(s[s.index(b"(") + 1 : s.rindex(b")")]))
        for tm in re.finditer(rb"\[((?:[^\[\]]|\\.)*)\]\s*TJ", content):
            for sm in re.finditer(rb"\((?:[^()\\]|\\.)*\)", tm.group(1)):
                texts.append(_decode_pdf_string(sm.group(0)[1:-1]))
    return "\n".join(texts)


def extract_text_from_pdf(
    data: bytes, allow_ocr: bool = True, backend: str | None = None
) -> str:
    """Extrait le texte d'un PDF selon le backend choisi.

    backend : None → `FLOW_OCR_BACKEND` (défaut `auto`). `allow_ocr=False` force
    la seule couche texte (OCR désactivé).
    """
    chosen = (backend or os.environ.get("FLOW_OCR_BACKEND", "auto")).strip().lower()
    if chosen == "mistral":
        return extract_text_mistral(data)
    if not allow_ocr:
        return _extract_text_layer(data)
    text = _extract_text_layer(data)
    if chosen == "paddle" or (chosen == "auto" and needs_ocr(text)):
        text = _ocr_paddle_pdf(data)
    return text
