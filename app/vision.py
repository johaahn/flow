"""Pipeline documentaire multimodal (proxy zéro rétention côté serveur).

Pour chaque document (PDF ou image), le LLM reçoit **l'image des pages ET,
optionnellement, la sortie OCR texte** (`ocr_enabled=True`) : le texte OCR
sert d'ancrage factuel (chiffres, SIRET, IBAN) que le VLM peut confirmer
visuellement, ce qui réduit les hallucinations sur les montants.

Entrées/sorties :
- `extract_document(data, filename, ocr_enabled)` → dict JSON structuré
  (type_document, lignes d'écritures proposées, champs facture) ;
- rien n'est persisté : le proxy route ne fait que lire le fichier uploadé.

Backends : voir `app/ocr.py` (FLOW_OCR_BACKEND) et `app/llm.py` (FLOW_LLM_BACKEND).
Le mode image seule (OCR désactivé) requiert un VLM : backend LLM `mistral`.
"""

import base64
import json
import os

from app import llm, ocr

MAX_PAGES = 5
RENDER_DPI = 150

EXTRACTION_PROMPT = """Tu es un extracteur de documents comptables français (facture, note de frais, relevé bancaire).
Réponds UNIQUEMENT un objet JSON, sans texte autour :
{
  "type_document": "facture|note_de_frais|releve_bancaire|autre",
  "fournisseur": "", "siret": "", "numero_facture": "", "date_facture": "AAAA-MM-JJ",
  "montant_ht": 0.0, "montant_tva": 0.0, "montant_ttc": 0.0, "taux_tva": 0.0,
  "lignes": [{"date": "AAAA-MM-JJ", "libelle": "", "montant": 0.0, "compte_suggere": ""}]
}
Règles : dates au format AAAA-MM-JJ, montants en nombre décimal (point), signe négatif pour un crédit.
N'invente aucun chiffre : si un champ n'est pas lisible, mets "" ou 0.0.
"""


class VisionUnavailable(Exception):
    pass


def render_pdf_pages(data: bytes, dpi: int = RENDER_DPI, max_pages: int = MAX_PAGES) -> list[str]:
    """Rasterise les pages d'un PDF en data URIs PNG base64 (pymupdf, import paresseux)."""
    try:
        import fitz  # pymupdf
    except ImportError as exc:
        raise VisionUnavailable(
            "Rendu des pages PDF : pip install pymupdf (ou envoyer une image PNG/JPEG)"
        ) from exc
    doc = fitz.open(stream=data, filetype="pdf")
    uris = []
    for i, page in enumerate(doc):
        if i >= max_pages:
            break
        pix = page.get_pixmap(dpi=dpi)
        uris.append("data:image/png;base64," + base64.b64encode(pix.tobytes("png")).decode("ascii"))
    doc.close()
    if not uris:
        raise VisionUnavailable("PDF sans page rendable")
    return uris


def image_data_uri(data: bytes, mime: str = "image/png") -> str:
    return f"data:{mime};base64," + base64.b64encode(data).decode("ascii")


def _parse_json_object(raw: str) -> dict:
    start = raw.find("{")
    end = raw.rfind("}")
    if start == -1 or end == -1:
        raise VisionUnavailable("Réponse LLM non parsable (pas d'objet JSON)")
    try:
        return json.loads(raw[start : end + 1])
    except json.JSONDecodeError as exc:
        raise VisionUnavailable(f"Réponse LLM non parsable : {exc}") from exc


def extract_document(
    data: bytes,
    filename: str = "",
    ocr_enabled: bool = True,
    backend_ocr: str | None = None,
    max_pages: int = MAX_PAGES,
) -> dict:
    """Extrait le contenu structuré d'un document.

    ocr_enabled=True : le LLM reçoit image(s) + texte OCR (ancrage factuel).
    ocr_enabled=False : image seule (VLM pur, requiert FLOW_LLM_BACKEND=mistral).
    """
    if data[:4] == b"%PDF":
        images = render_pdf_pages(data, max_pages=max_pages)
    else:
        images = [image_data_uri(data, "image/jpeg" if data[:3] == b"\xff\xd8\xff" else "image/png")]
    texte = ""
    if ocr_enabled:
        texte = ocr.extract_text_from_pdf(data, allow_ocr=True, backend=backend_ocr) if data[:4] == b"%PDF" else ""
    prompt = EXTRACTION_PROMPT + f"\nDocument : {filename}\n"
    if texte:
        prompt += f"\n--- TEXTE OCR DU DOCUMENT ---\n{texte[:12000]}\n--- FIN TEXTE OCR ---\n"
        prompt += "Utilise le texte OCR comme source factuelle des chiffres et valide-le visuellement sur l'image."
    else:
        prompt += "\n(Aucun texte OCR fourni : lis directement l'image.)"
    raw = llm.generate(prompt, images=images)
    result = _parse_json_object(raw)
    result.setdefault("lignes", [])
    result["source"] = filename
    result["ocr_enabled"] = ocr_enabled
    return result
