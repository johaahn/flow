"""Extraction de texte de PDF côté serveur, sans dépendance externe.

Extrait la couche texte des PDF (flux compressés FlateDecode ou bruts, opérateurs Tj/TJ).
Les PDF purement scannés (image sans couche texte) nécessiteront le moteur OCR de l'API
à définir ultérieurement.
"""

import re
import zlib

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


def extract_text_from_pdf(data: bytes) -> str:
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
