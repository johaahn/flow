#!/usr/bin/env python3
"""Évaluation hors ligne du pipeline OCR+LLM multimodal contre un FEC expert.

Ground truth : un FEC (fichier des écritures comptables, article A.47 A-1 LPF)
validé par l'expert-comptable, où PieceRef = nom du fichier PDF (convention EF-21).
Corpus : un répertoire de PDFs organisé par client et année :
    <docs>/<client>/<annee>/*.pdf
(ou directement un répertoire de PDFs).

Usage :
    python tools/eval_pipeline.py --fec FEC.txt --docs data/eval \
        [--ocr on|off] [--backend auto|mistral|local|mock] [--limit N] [--json]

- backend auto/local : OCR couche texte (+PaddleOCR si installé) puis LLM local ;
- backend mistral     : Mistral OCR + VLM via MISTRAL_API_KEY ;
- backend mock        : extraction déterministe depuis la couche texte (tests CI,
  aucune dépendance ni réseau).
- ocr off             : le LLM ne reçoit que l'image (VLM pur, backend mistral).

Le score compare les lignes extraites aux lignes FEC : matching par PieceRef
(nom de fichier) puis par (date, montant signé) ; précision champ par champ
(date, montant, compte) ; score_global = 100 x (0,5 x F1_lignes + 0,5 x couverture_docs).
Aucune donnée n'est persistée : rapport stdout uniquement.
"""

import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app import fec, ocr, releve, vision  # noqa: E402

TOLERANCE_MONTANT = 0.01


def discover_documents(root: str) -> list[dict]:
    """Retourne [{client, annee, path, filename}] — sous-répertoires <client>/<annee>/ ou PDFs directs."""
    docs = []
    if not os.path.isdir(root):
        return docs
    subdirs = [d for d in sorted(os.listdir(root)) if os.path.isdir(os.path.join(root, d))]
    pdfs_directs = [f for f in sorted(os.listdir(root)) if f.lower().endswith(".pdf")]
    if subdirs and not pdfs_directs:
        for client in subdirs:
            client_dir = os.path.join(root, client)
            annees = [d for d in sorted(os.listdir(client_dir)) if os.path.isdir(os.path.join(client_dir, d))]
            if annees:
                for annee in annees:
                    for f in sorted(os.listdir(os.path.join(client_dir, annee))):
                        if f.lower().endswith(".pdf"):
                            docs.append({
                                "client": client,
                                "annee": annee,
                                "path": os.path.join(client_dir, annee, f),
                                "filename": f,
                            })
            else:
                for f in sorted(os.listdir(client_dir)):
                    if f.lower().endswith(".pdf"):
                        docs.append({"client": client, "annee": "", "path": os.path.join(client_dir, f), "filename": f})
    else:
        for f in pdfs_directs:
            docs.append({"client": os.path.basename(root), "annee": "", "path": os.path.join(root, f), "filename": f})
    return docs


def _piece_key(name: str) -> str:
    return os.path.splitext(name or "")[0].strip().lower()


def build_fec_index(rows: list[dict]) -> dict:
    """Index du FEC ground truth : par PieceRef + liste globale normalisée."""
    par_piece: dict[str, list[dict]] = {}
    lignes = []
    for row in rows:
        try:
            date = fec._parse_date_fec(row.get("EcritureDate", ""))
        except ValueError:
            date = ""
        montant = round(fec._parse_montant(row.get("Debit", "0")) - fec._parse_montant(row.get("Credit", "0")), 2)
        ligne = {
            "date": date,
            "montant": montant,
            "compte": (row.get("CompteNum") or "").strip(),
            "libelle": (row.get("EcritureLib") or "").strip(),
            "piece_ref": (row.get("PieceRef") or "").strip(),
        }
        lignes.append(ligne)
        key = _piece_key(ligne["piece_ref"]) or ligne["piece_ref"].lower()
        if key:
            par_piece.setdefault(key, []).append(ligne)
    return {"lignes": lignes, "par_piece": par_piece}


def normalize_extraction(doc: dict) -> list[dict]:
    """Lignes extraites par le pipeline, normalisées (date AAAA-MM-JJ, montant signé)."""
    out = []
    for ln in doc.get("lignes") or []:
        try:
            montant = round(float(ln.get("montant", 0) or 0), 2)
        except (TypeError, ValueError):
            montant = 0.0
        out.append({
            "date": str(ln.get("date", ""))[:10],
            "montant": montant,
            "libelle": str(ln.get("libelle", "")),
            "compte": str(ln.get("compte_suggere") or ln.get("compte") or "").strip(),
        })
    return out


def mock_extract(data: bytes, filename: str) -> dict:
    """Backend mock (CI, hors ligne) : couche texte du PDF + parse déterministe."""
    return mock_extract_texte(ocr.extract_text_from_pdf(data, allow_ocr=False), filename)


def mock_extract_texte(texte: str, filename: str) -> dict:
    """Parse déterministe d'un texte OCR déjà extrait (réutilisé par le benchmark LLM)."""
    lignes = releve.parse_releve(texte)
    if not lignes:
        m_date = re.search(r"(\d{2})[./](\d{2})[./](\d{4})", texte)
        m_ttc = re.search(r"(?:total\s*(?:ttc|à\s*payer)|ttc)\D*([\d\s]+),(\d{2})", texte, re.I)
        lignes = []
        if m_ttc:
            montant = float(m_ttc.group(1).replace(" ", "") + "." + m_ttc.group(2))
            m_ref = re.search(r"(?:facture|n°|n)\s*[:\s]*([A-Z0-9-]+)", texte, re.I)
            lignes.append({
                "date": f"{m_date.group(3)}-{m_date.group(2)}-{m_date.group(1)}" if m_date else "",
                "libelle": (m_ref.group(1) if m_ref else filename),
                "montant": montant,
                "compte_suggere": "",
            })
    return {
        "type_document": "releve_bancaire" if len(lignes) > 1 else "facture",
        "lignes": lignes,
        "source": filename,
        "ocr_enabled": True,
        "mock": True,
    }


def match_document(extraites: list[dict], fec_index: dict, filename: str) -> dict:
    """Compare les lignes extraites d'un document aux lignes FEC (même PieceRef d'abord)."""
    key = _piece_key(filename)
    candidats = fec_index["par_piece"].get(key, []) or []
    if not candidats:
        candidats = fec_index["lignes"]
    match_exact = 0
    match_partiel = 0
    faux_positifs = 0
    champs = {"date_ok": 0, "montant_ok": 0, "compte_ok": 0, "compte_total": 0}
    couvertes: set[int] = set()
    for ex in extraites:
        hit = None
        for i, cand in enumerate(candidats):
            if abs(abs(cand["montant"]) - abs(ex["montant"])) <= TOLERANCE_MONTANT and cand["date"] == ex["date"]:
                hit = (i, cand, "exact")
                break
        if hit is None:
            for i, cand in enumerate(candidats):
                if abs(abs(cand["montant"]) - abs(ex["montant"])) <= TOLERANCE_MONTANT:
                    hit = (i, cand, "partiel")
                    break
        if hit is None:
            faux_positifs += 1
            continue
        i, cand, kind = hit
        couvertes.add(id(cand))
        if kind == "exact":
            match_exact += 1
        else:
            match_partiel += 1
        if cand["date"] == ex["date"]:
            champs["date_ok"] += 1
        if abs(abs(cand["montant"]) - abs(ex["montant"])) <= TOLERANCE_MONTANT:
            champs["montant_ok"] += 1
        if ex["compte"]:
            champs["compte_total"] += 1
            if ex["compte"] == cand["compte"]:
                champs["compte_ok"] += 1
    return {
        "lignes_extraites": len(extraites),
        "match_exact": match_exact,
        "match_partiel": match_partiel,
        "faux_positifs": faux_positifs,
        "fec_couvertes": len(couvertes),
        "fec_total_piece": len(fec_index["par_piece"].get(key, [])),
        "champs": champs,
    }


def evaluate(fec_path: str, docs_root: str, ocr_on: bool, backend: str, limit: int | None = None) -> dict:
    with open(fec_path, "rb") as f:
        rows, err = fec.parse_fec(f.read())
    if err:
        raise SystemExit(f"FEC illisible : {err}")
    fec_index = build_fec_index(rows)
    docs = discover_documents(docs_root)
    if limit:
        docs = docs[:limit]
    per_doc = []
    tot = {"lignes_extraites": 0, "match_exact": 0, "match_partiel": 0, "faux_positifs": 0,
           "champs": {"date_ok": 0, "montant_ok": 0, "compte_ok": 0, "compte_total": 0}}
    fec_lignes_couvertes = 0
    for d in docs:
        with open(d["path"], "rb") as f:
            data = f.read()
        if backend == "mock":
            doc = mock_extract(data, d["filename"])
        else:
            doc = vision.extract_document(data, d["filename"], ocr_enabled=ocr_on,
                                          backend_ocr=None if backend == "mistral" else "auto")
        extraites = normalize_extraction(doc)
        m = match_document(extraites, fec_index, d["filename"])
        per_doc.append({**d, **m, "type_document": doc.get("type_document", "")})
        for k in ("lignes_extraites", "match_exact", "match_partiel", "faux_positifs"):
            tot[k] += m[k]
        for k in tot["champs"]:
            tot["champs"][k] += m["champs"][k]
        fec_lignes_couvertes += m["fec_couvertes"]
    lignes_fec = len(fec_index["lignes"])
    precision = tot["match_exact"] / tot["lignes_extraites"] if tot["lignes_extraites"] else 0.0
    recall = fec_lignes_couvertes / lignes_fec if lignes_fec else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    docs_avec_piece = sum(1 for d in per_doc if d["fec_total_piece"] > 0)
    docs_couverts = sum(1 for d in per_doc if d["match_exact"] + d["match_partiel"] > 0)
    couverture_docs = docs_couverts / docs_avec_piece if docs_avec_piece else 0.0
    score_global = round(100 * (0.5 * f1 + 0.5 * couverture_docs), 2)
    return {
        "fec": os.path.basename(fec_path),
        "docs_root": docs_root,
        "backend": backend,
        "ocr_enabled": ocr_on,
        "docs_total": len(per_doc),
        "docs_avec_piece_fec": docs_avec_piece,
        "docs_couverts": docs_couverts,
        "lignes_fec": lignes_fec,
        "lignes_fec_couvertes": fec_lignes_couvertes,
        "lignes_extraites": tot["lignes_extraites"],
        "match_exact": tot["match_exact"],
        "match_partiel": tot["match_partiel"],
        "faux_positifs": tot["faux_positifs"],
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "champ_accuracy": {
            "date": round(tot["champs"]["date_ok"] / tot["match_exact"], 4) if tot["match_exact"] else None,
            "montant": round(tot["champs"]["montant_ok"] / tot["match_exact"], 4) if tot["match_exact"] else None,
            "compte": round(tot["champs"]["compte_ok"] / tot["champs"]["compte_total"], 4) if tot["champs"]["compte_total"] else None,
        },
        "score_global": score_global,
        "documents": per_doc,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Évalue le pipeline OCR+LLM contre un FEC expert (hors ligne)")
    ap.add_argument("--fec", required=True, help="chemin du FEC (ground truth, PieceRef = nom de fichier PDF)")
    ap.add_argument("--docs", required=True, help="répertoire racine <client>/<annee>/*.pdf (ou dossier de PDFs)")
    ap.add_argument("--ocr", choices=["on", "off"], default="on", help="OCR en entrée du LLM (défaut on)")
    ap.add_argument("--backend", choices=["auto", "mistral", "local", "mock"], default="auto",
                    help="mistral = API Mistral (MISTRAL_API_KEY) ; mock = déterministe hors ligne (CI)")
    ap.add_argument("--limit", type=int, default=None, help="limite le nombre de documents évalués")
    ap.add_argument("--json", action="store_true", help="rapport JSON complet")
    args = ap.parse_args(argv)

    report = evaluate(args.fec, args.docs, args.ocr == "on", args.backend, args.limit)
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"FEC {report['fec']} — {report['lignes_fec']} lignes | backend={report['backend']} ocr={report['ocr_enabled']}")
        print(f"Documents : {report['docs_total']} (avec PieceRef FEC : {report['docs_avec_piece_fec']}, couverts : {report['docs_couverts']})")
        print(f"Lignes FEC couvertes : {report['lignes_fec_couvertes']}/{report['lignes_fec']} (recall={report['recall']})")
        print(f"Extraites : {report['lignes_extraites']} — exact={report['match_exact']} partiel={report['match_partiel']} faux positifs={report['faux_positifs']} (precision={report['precision']}, F1={report['f1']})")
        print(f"Champs : {report['champ_accuracy']}")
        print(f"SCORE GLOBAL : {report['score_global']}/100")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
