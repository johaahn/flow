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

EXTRACTION_PROMPT = """Tu es un comptable expert français. À partir d'une pièce (facture, note de frais, relevé bancaire),
produis une PROPOSITION D'ACTIONS comptables que l'expert validera. Réponds UNIQUEMENT un objet JSON :
{
  "date_retenue": "AAAA-MM-JJ",
  "type_document": "facture|note_de_frais|releve_bancaire|autre",
  "actions": [
    {"op": "insert_tiers", "data": {"type": "fournisseur|client", "nom": "", "siret": "", "siren": "",
       "tva_intra": "", "adresse": {"ligne1": "", "ligne2": "", "cp": "", "ville": "", "pays": "FR"},
       "email": "", "tel": "", "compte_aux": "", "iban": ""},
     "justification": "...", "preuve": {"extrait": "...", "page": 1}, "depend_de": []},
    {"op": "update_tiers", "data": {"tiers_id": 0}, "justification": "...", "preuve": null, "depend_de": []},
    {"op": "insert_compte", "data": {"numero": "", "libelle": ""}, "justification": "...", "preuve": null, "depend_de": []},
    {"op": "insert_ecriture", "data": {"date": "AAAA-MM-JJ", "journal": "AC|VE|BQ|OD", "compte": "",
       "tiers_id": 0, "libelle": "", "debit": 0.0, "credit": 0.0, "piece_ref": ""},
     "justification": "...", "preuve": null, "depend_de": []}
  ]
}
Règles : dates AAAA-MM-JJ, montants en décimal (point), débit/crédit positifs.
Facture achat = groupe (charge 6xx + TVA 44566x au débit, fournisseur 401xxx au crédit du TTC).
Note de frais = 6xx + 4456x au débit, remboursement 421/455 au crédit. Relevé = UNE écriture par ligne.
PieceRef = nom du fichier. N'invente aucun chiffre illisible ("" ou 0.0 + justification).
insert_tiers/update_tiers avec TOUS les champs légaux lus sur la pièce, AVANT les écritures (depend_de).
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
    result.setdefault("actions", [])
    result["source"] = filename
    result["ocr_enabled"] = ocr_enabled
    return result
