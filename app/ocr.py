"""Extraction de texte de PDF côté serveur.

Deux moteurs en cascade :
1. couche texte du PDF (flux FlateDecode ou bruts, opérateurs Tj/TJ) — sans dépendance ;
2. PaddleOCR **hors ligne** (self-hosted, optionnel : `pip install paddleocr pymupdf`)
   pour les PDF scannés, en rasterisant les pages via pymupdf.
"""

import re
import zlib


class OcrEngineUnavailable(Exception):
    pass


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


def extract_text_from_pdf(data: bytes, allow_ocr: bool = True) -> str:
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
    text = "\n".join(texts)
    if allow_ocr and needs_ocr(text):
        text = _ocr_paddle_pdf(data)
    return text
