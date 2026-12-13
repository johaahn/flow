"""Réduction d'une pièce PDF en noir et blanc, taille écran (pour stockage allégé).

Utilise pymupdf (fitz) si installé (import paresseux) ; sinon retourne le PDF d'origine.
"""

import os

SCREEN_DPI = int(os.environ.get("FLOW_PIECE_DPI", "96"))


def reduce_pdf_bw(data: bytes) -> bytes:
    try:
        import fitz  # pymupdf
    except ImportError:
        return data
    src = fitz.open(stream=data, filetype="pdf")
    out = fitz.open()
    for page in src:
        pix = page.get_pixmap(dpi=SCREEN_DPI, colorspace=fitz.csGRAY)
        out.insert_pdf(src, from_page=page.number, to_page=page.number)
        # remplace la page par sa version NB rasterisée
        out.delete_page(out.page_count - 1)
        new_page = out.new_page(width=page.rect.width, height=page.rect.height)
        new_page.insert_image(new_page.rect, pixmap=pix)
    return out.tobytes()
