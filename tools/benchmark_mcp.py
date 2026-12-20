#!/usr/bin/env python3
"""Mock du MCP flow pour le benchmark (EF-53) : serveur MCP stdio qui sert un FEC.

Contrat IDENTIQUE au MCP flow (electron/mcp-server.js), sans proposer_compte :
c'est le LLM qui propose. Outils exposés :
  - list_tiers({role, type?, nom?})            -> tiers extraits du FEC (CompAuxNum/CompAuxLib)
  - list_ecritures({role, date_debut?, date_fin?, compte?, tiers?, libelle?,
                    piece_ref?, montant_min?, montant_max?, limit?})
                                              -> {ecritures, fec_text} (texte FEC 18 champs)
  - lire_document({role, fichier})            -> texte OCR de la pièce du corpus

Usage : lancé en sous-processus stdio par benchmark_llm.py (JSON-RPC ligne par ligne).
"""

import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app import fec as fec_mod  # noqa: E402

FEC_FIELDS = fec_mod.FEC_FIELDS


def _norm(s: str) -> str:
    import unicodedata
    return unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()


class FecMock:
    def __init__(self, fec_path: str, docs_root: str | None = None, ocr_backend: str = "text"):
        self.ocr_backend = ocr_backend  # text | auto | paddle | mistral
        with open(fec_path, "rb") as f:
            rows, err = fec_mod.parse_fec(f.read())
        if err:
            raise SystemExit(f"FEC illisible : {err}")
        self.rows = []
        for r in rows:
            try:
                date = fec_mod._parse_date_fec(r.get("EcritureDate", ""))
            except ValueError:
                date = ""
            self.rows.append({
                "raw": r,
                "date": date,
                "compte": (r.get("CompteNum") or "").strip(),
                "libelle": (r.get("EcritureLib") or "").strip(),
                "piece_ref": (r.get("PieceRef") or "").strip(),
                "tiers": (r.get("CompAuxLib") or "").strip(),
                "compaux": (r.get("CompAuxNum") or "").strip(),
                "montant": round(fec_mod._parse_montant(r.get("Debit", "0")) - fec_mod._parse_montant(r.get("Credit", "0")), 2),
                "journal": (r.get("JournalCode") or "").strip(),
            })
        self.docs_root = docs_root or ""

    def tiers(self, type_: str | None = None, nom: str | None = None) -> list[dict]:
        vus = {}
        for r in self.rows:
            if r["compaux"] and r["compaux"] not in vus:
                vus[r["compaux"]] = {"id": r["compaux"], "compte_aux": r["compaux"], "nom": r["tiers"], "type": "fournisseur"}
        out = list(vus.values())
        if nom:
            n = _norm(nom)
            out = [t for t in out if n in _norm(t["nom"])]
        if type_:
            out = [t for t in out if t["type"] == type_]
        return out

    def ecritures(self, **f) -> list[dict]:
        rows = self.rows
        if f.get("date_debut"):
            rows = [r for r in rows if r["date"] >= f["date_debut"]]
        if f.get("date_fin"):
            rows = [r for r in rows if r["date"] <= f["date_fin"]]
        if f.get("compte"):
            rows = [r for r in rows if r["compte"] == f["compte"] or r["compte"].startswith(f["compte"])]
        if f.get("tiers"):
            n = _norm(f["tiers"])
            rows = [r for r in rows if n in _norm(r["tiers"]) or r["compaux"] == f["tiers"]]
        if f.get("libelle"):
            n = _norm(f["libelle"])
            rows = [r for r in rows if n in _norm(r["libelle"])]
        if f.get("piece_ref"):
            rows = [r for r in rows if f["piece_ref"] in r["piece_ref"]]
        if f.get("montant_min") is not None:
            rows = [r for r in rows if abs(r["montant"]) >= f["montant_min"]]
        if f.get("montant_max") is not None:
            rows = [r for r in rows if abs(r["montant"]) <= f["montant_max"]]
        total = len(rows)
        limit = f.get("limit")
        if limit:
            rows = rows[: int(limit)]
        return rows, total

    def fec_text(self, rows: list[dict]) -> str:
        header = "\t".join(FEC_FIELDS)
        lignes = []
        for r in rows:
            cols = [r["raw"].get(c, "") for c in FEC_FIELDS]
            lignes.append("\t".join(cols))
        return "\n".join([header] + lignes)

    def lire_document(self, fichier: str) -> dict:
        path = os.path.join(self.docs_root, fichier)
        if not os.path.isfile(path):
            return {"ok": False, "error": f"fichier introuvable : {fichier}"}
        from app import ocr
        with open(path, "rb") as f:
            data = f.read()
        backend = self.ocr_backend
        try:
            if backend == "text":
                texte = ocr.extract_text_from_pdf(data, allow_ocr=False)
            else:
                texte = ocr.extract_text_from_pdf(data, allow_ocr=True, backend=backend)
        except ocr.OcrEngineUnavailable as exc:
            return {"ok": False, "error": f"OCR '{backend}' indisponible : {exc}", "fichier": fichier}
        return {"ok": True, "fichier": fichier, "texte_ocr": texte, "ocr_backend": backend}


TOOLS = [
    {"name": "list_tiers", "description": "Liste les tiers. Filtres : type, nom (floue).",
     "inputSchema": {"type": "object", "properties": {"role": {"type": "string"}, "type": {"type": "string"}, "nom": {"type": "string"}}, "required": ["role"]}},
    {"name": "list_ecritures", "description": "Recherche d'écritures avec filtres : date_debut, date_fin, compte, tiers, libelle, piece_ref, montant_min, montant_max, limit. Renvoie ecritures + fec_text.",
     "inputSchema": {"type": "object", "properties": {"role": {"type": "string"}, "date_debut": {"type": "string"}, "date_fin": {"type": "string"}, "compte": {"type": "string"}, "tiers": {"type": "string"}, "libelle": {"type": "string"}, "piece_ref": {"type": "string"}, "montant_min": {"type": "number"}, "montant_max": {"type": "number"}, "limit": {"type": "number"}}, "required": ["role"]}},
    {"name": "lire_document", "description": "Texte OCR d'une pièce du corpus.",
     "inputSchema": {"type": "object", "properties": {"role": {"type": "string"}, "fichier": {"type": "string"}}, "required": ["role", "fichier"]}},
]


def handle(mock: FecMock, body: dict) -> dict:
    rid, method = body.get("id"), body.get("method")
    params = body.get("params") or {}
    if method == "initialize":
        return {"jsonrpc": "2.0", "id": rid, "result": {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}}, "serverInfo": {"name": "flow-benchmark-mock", "version": "0.1.0"}}}
    if method == "ping":
        return {"jsonrpc": "2.0", "id": rid, "result": {}}
    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": rid, "result": {"tools": TOOLS}}
    if method == "tools/call":
        name, args = params.get("name"), params.get("arguments") or {}
        try:
            if name == "list_tiers":
                return {"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": json.dumps({"ok": True, "tiers": mock.tiers(args.get("type"), args.get("nom"))}, ensure_ascii=False)}]}}
            if name == "list_ecritures":
                rows, total = mock.ecritures(**{k: v for k, v in args.items() if k != "role"})
                payload = {"ok": True, "nb_total": total, "ecritures": rows, "fec_text": mock.fec_text(rows)}
                return {"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False)}]}}
            if name == "lire_document":
                return {"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": json.dumps(mock.lire_document(args.get("fichier", "")), ensure_ascii=False)}]}}
            return {"jsonrpc": "2.0", "id": rid, "error": {"code": -32602, "message": f"outil inconnu : {name}"}}
        except Exception as exc:
            return {"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False)}], "isError": True}}
    return {"jsonrpc": "2.0", "id": rid, "error": {"code": -32601, "message": f"méthode inconnue : {method}"}}


def main() -> int:
    fec_path = os.environ.get("BENCH_FEC", "")
    docs_root = os.environ.get("BENCH_DOCS", "")
    ocr_backend = os.environ.get("BENCH_OCR", "text")  # text | auto | paddle | mistral
    if not fec_path:
        print("BENCH_FEC requis", file=sys.stderr)
        return 2
    mock = FecMock(fec_path, docs_root, ocr_backend)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            out = handle(mock, json.loads(line))
        except json.JSONDecodeError:
            continue
        sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
        sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
