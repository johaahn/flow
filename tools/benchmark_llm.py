#!/usr/bin/env python3
"""Benchmark de la fonction genererEcritures (LLM pur) — EF-53.

Protocole (le LLM ne filtre JAMAIS les dates, c'est le harness) :
  étape 0  : pour chaque pièce <docs>/<client>/<annee>/*.pdf, date_ref = date des
             écritures du FEC N dont PieceRef = nom du fichier (ground truth).
  pass 1   : SANS apprentissage — le LLM ne voit que la pièce (image/OCR) et produit
             {date_retenue, actions}. Matching champ par champ vs FEC N -> score pass 1.
             Résultat écrit en JSON (--sortie-pass1) ; les cas KO sont corrigés À LA MAIN
             via --corrections corrections.json {fichier: {"date_retenue": "...", "manuel": true}}.
  pass 2   : AVEC apprentissage — passé = FEC N filtré date >= date_ref (lu dans le JSON
             pass 1 / corrections), servi au LLM via le MCP mock (list_ecritures filtré).
             -> score pass 2.  delta = pass2 - pass1 = gain de l'accès au passé.

Usage :
    python tools/benchmark_llm.py --fec FEC_N.txt --docs data/eval \
        [--llm mock|mistral-vlm|mistral-text|smolvlm2-2b|smolvlm2-500m|smollm2-360m|qwen2.5-vl-3b]
        [--ocr text|auto|paddle|mistral] [--corrections corrections.json] [--sortie-pass1 res.json] [--json]
"""

import argparse
import json
import os
import subprocess
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app import fec as fec_mod  # noqa: E402
from app import vision  # noqa: E402
import eval_pipeline  # noqa: E402  (tools/ est dans sys.path via ce script)

CHAMPS_ECRITURE = ["date", "journal", "compte", "tiers", "libelle", "montant", "piece_ref"]


# --- client MCP stdio vers le mock ---

class McpMockClient:
    def __init__(self, fec_path: str, docs_root: str, ocr_backend: str = "text"):
        env = dict(os.environ, BENCH_FEC=fec_path, BENCH_DOCS=docs_root, BENCH_OCR=ocr_backend)
        self.proc = subprocess.Popen(
            [sys.executable, os.path.join(os.path.dirname(__file__), "benchmark_mcp.py")],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env, text=True,
        )
        self._id = 0
        self._call("initialize", {})

    def _call(self, method: str, params: dict) -> dict:
        self._id += 1
        req = {"jsonrpc": "2.0", "id": self._id, "method": method, "params": params}
        self.proc.stdin.write(json.dumps(req) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        return json.loads(line)

    def call_tool(self, name: str, args: dict) -> dict:
        resp = self._call("tools/call", {"name": name, "arguments": {"role": "expert", **args}})
        text = resp["result"]["content"][0]["text"]
        return json.loads(text)

    def close(self):
        try:
            self.proc.stdin.close()
            self.proc.wait(timeout=5)
        except Exception:
            self.proc.kill()


def date_ref_piece(fec_index: dict, filename: str) -> tuple[str, list[dict]]:
    key = eval_pipeline._piece_key(filename)
    lignes = fec_index["par_piece"].get(key, [])
    return (lignes[0]["date"] if lignes else ""), lignes


def actions_vers_lignes(actions: list[dict]) -> list[dict]:
    out = []
    for a in actions:
        if a.get("op") != "insert_ecriture":
            continue
        d = a.get("data") or {}
        out.append({
            "date": str(d.get("date", ""))[:10],
            "montant": round(float(d.get("debit") or 0) - float(d.get("credit") or 0), 2),
            "libelle": str(d.get("libelle", "")),
            "compte": str(d.get("compte", "")),
        })
    return out


def metriques(extraites: list[dict], fec_index: dict, filename: str) -> dict:
    m = eval_pipeline.match_document(extraites, fec_index, filename)
    gt = fec_index["par_piece"].get(eval_pipeline._piece_key(filename), [])
    champs_ok = {c: 0 for c in CHAMPS_ECRITURE}
    nb_match = 0
    for ex in extraites:
        cand = None
        for g in gt:
            if abs(abs(g["montant"]) - abs(ex["montant"])) <= 0.01 and g["date"] == ex["date"]:
                cand = g
                break
        if not cand:
            continue
        nb_match += 1
        if cand["date"] == ex["date"]:
            champs_ok["date"] += 1
        if cand["compte"] == (ex.get("compte") or ""):
            champs_ok["compte"] += 1
        if cand["libelle"] and ex["libelle"] and cand["libelle"].lower() in ex["libelle"].lower() or ex["libelle"].lower() in (cand["libelle"] or "").lower():
            champs_ok["libelle"] += 1
        champs_ok["montant"] += 1
        if cand["piece_ref"]:
            champs_ok["piece_ref"] += 1
    return {
        **m,
        "champs_ok": champs_ok,
        "nb_match": nb_match,
        "taux_champs": {c: (round(champs_ok[c] / nb_match, 4) if nb_match else None) for c in CHAMPS_ECRITURE},
    }


def score_global(mets: list[dict], fec_index: dict) -> float:
    lignes_fec = len(fec_index["lignes"])
    extraites = sum(m["lignes_extraites"] for m in mets)
    exact = sum(m["match_exact"] for m in mets)
    couv = sum(m["fec_couvertes"] for m in mets)
    precision = exact / extraites if extraites else 0.0
    recall = couv / lignes_fec if lignes_fec else 0.0
    f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0.0
    compte_ok = sum((m["champs_ok"]["compte"]) for m in mets)
    compte_tot = sum(m["nb_match"] for m in mets)
    taux_compte = compte_ok / compte_tot if compte_tot else 0.0
    return round(100 * (0.5 * f1 + 0.5 * taux_compte), 2)


def llm_mock_sans_passe(doc_texte: str, filename: str) -> dict:
    doc = eval_pipeline.mock_extract_texte(doc_texte, filename)
    actions = []
    for ln in doc.get("lignes", []):
        m = float(ln.get("montant") or 0)
        actions.append({
            "op": "insert_ecriture",
            "data": {"date": ln.get("date", ""), "journal": "AC", "compte": "", "libelle": ln.get("libelle", ""),
                     "debit": m if m >= 0 else 0.0, "credit": -m if m < 0 else 0.0, "piece_ref": os.path.splitext(filename)[0]},
            "justification": "mock sans apprentissage", "preuve": None, "depend_de": [],
        })
    return {"date_retenue": (doc.get("lignes") or [{}])[0].get("date", ""), "actions": actions}


def llm_mock_avec_passe(doc_texte: str, filename: str, passe_fec_text: str) -> dict:
    """Mock 'avec apprentissage' : le LLM choisit dans le passé l'écriture de même montant."""
    base = llm_mock_sans_passe(doc_texte, filename)
    lignes_passe = [ln for ln in passe_fec_text.splitlines()[1:] if ln.strip()]
    for a in base["actions"]:
        m = round(float(a["data"]["debit"]) - float(a["data"]["credit"]), 2)
        for lp in lignes_passe:
            cols = lp.split("\t")
            if len(cols) < 18:
                continue
            try:
                montant = round(float(cols[11].replace(",", ".")) - float(cols[12].replace(",", ".")), 2)
            except ValueError:
                continue
            if abs(abs(montant) - abs(m)) <= 0.01:
                a["data"]["compte"] = cols[4]
                a["data"]["journal"] = cols[0]
                a["data"]["libelle"] = cols[10] or a["data"]["libelle"]
                a["justification"] = "compte repris de l'historique (même montant)"
                break
    return base


# Registre des LLM testables. `multimodal=True` -> l'image de la pièce est envoyée
# automatiquement au modèle (le flag --image n'existe plus : c'est une capacité du modèle).
LLM_REGISTRY = {
    "mock":            {"kind": "mock", "multimodal": False, "note": "CI, déterministe, hors ligne"},
    "mistral-vlm":     {"kind": "mistral", "model": "pixtral-large-latest", "multimodal": True,
                        "note": "API Mistral (MISTRAL_API_KEY), VLM Pixtral"},
    "mistral-text":    {"kind": "mistral", "model": "mistral-large-latest", "multimodal": False,
                        "note": "API Mistral (MISTRAL_API_KEY), texte seul"},
    "smolvlm2-2b":     {"kind": "hf", "repo": "HuggingFaceTB/SmolVLM2-2.2B-Instruct", "multimodal": True,
                        "note": "local, Apache 2.0, ~2 Go VRAM, VLM documents (DocVQA ~80%)"},
    "smolvlm2-500m":   {"kind": "hf", "repo": "HuggingFaceTB/SmolVLM2-500M-Instruct", "multimodal": True,
                        "note": "local, très léger (<1 Go VRAM)"},
    "smollm2-360m":    {"kind": "hf", "repo": "HuggingFaceTB/SmolLM2-360M-Instruct", "multimodal": False,
                        "note": "local, TEXT-ONLY (pas de vision) : lit uniquement le texte OCR"},
    "qwen2.5-vl-3b":   {"kind": "hf", "repo": "Qwen/Qwen2.5-VL-3B-Instruct", "multimodal": True,
                        "note": "local, ~3.6 Go VRAM Q4, très bon sur documents/factures"},
}


def run_hf_model(repo: str, prompt: str, image_b64: str | None, multimodal: bool, models_dir: str) -> str:
    """Inférence locale HuggingFace (transformers, imports paresseux).

    Les poids sont téléchargés automatiquement (snapshot HF) dans models_dir
    s'ils n'y sont pas déjà — exécution 100 % locale ensuite.
    """
    from app.models import ensure_hf_model
    local_path = ensure_hf_model(repo, models_dir)
    try:
        import base64
        import io

        import torch
        from PIL import Image
        from transformers import (
            AutoModelForCausalLM,
            AutoModelForImageTextToText,
            AutoProcessor,
            AutoTokenizer,
        )
    except ImportError as exc:
        raise RuntimeError(f"pip install transformers torch pillow requis pour {repo} : {exc}") from exc
    if multimodal:
        processor = AutoProcessor.from_pretrained(local_path)
        model = AutoModelForImageTextToText.from_pretrained(local_path, dtype="auto")
        content = []
        if image_b64:
            content.append({"type": "image", "image": Image.open(io.BytesIO(base64.b64decode(image_b64)))})
        content.append({"type": "text", "text": prompt})
        messages = [{"role": "user", "content": content}]
        inputs = processor.apply_chat_template(messages, add_generation_prompt=True, tokenize=True,
                                               return_dict=True, return_tensors="pt")
        out = model.generate(**inputs, max_new_tokens=2048)
        return processor.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True)
    tok = AutoTokenizer.from_pretrained(local_path)
    model = AutoModelForCausalLM.from_pretrained(local_path, dtype="auto")
    inputs = tok(prompt, return_tensors="pt")
    out = model.generate(**inputs, max_new_tokens=2048)
    return tok.decode(out[0][inputs["input_ids"].shape[1]:], skip_special_tokens=True)


def run_llm_reel(texte_ocr: str, image_b64: str | None, historique: str | None, filename: str, llm_name: str, models_dir: str = "data/models") -> dict:
    spec = LLM_REGISTRY[llm_name]
    prompt = vision.EXTRACTION_PROMPT + f"\nDocument : {filename}\n"
    if texte_ocr:
        prompt += f"\n--- TEXTE OCR ---\n{texte_ocr[:12000]}\n--- FIN ---\n"
    if historique:
        prompt += f"\n--- HISTORIQUE (FEC, dates >= date de la pièce) ---\n{historique[:20000]}\n--- FIN ---\n"
    if spec["kind"] == "mistral":
        from app import llm
        images = [f"data:image/png;base64,{image_b64}"] if (spec["multimodal"] and image_b64) else None
        raw = llm._generate_mistral(prompt, images=images, model=spec["model"])
    else:
        raw = run_hf_model(spec["repo"], prompt, image_b64 if spec["multimodal"] else None, spec["multimodal"], models_dir)
    return vision._parse_json_object(raw)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Benchmark genererEcritures (EF-53) : pass 1 sans passé, pass 2 avec FEC filtré date >= date_ref")
    ap.add_argument("--fec", required=True, help="FEC N (année en cours) — ground truth + passé")
    ap.add_argument("--docs", required=True, help="répertoire <client>/<annee>/*.pdf")
    ap.add_argument("--llm", choices=list(LLM_REGISTRY), default="mock",
                    help="LLM testé ; l'image n'est envoyée que si le modèle est multimodal (voir LLM_REGISTRY)")
    ap.add_argument("--models-dir", default=os.environ.get("FLOW_MODELS_DIR", "data/models"),
                    help="cache local des poids HF téléchargés automatiquement (modèles locaux)")
    ap.add_argument("--ocr", choices=["text", "auto", "paddle", "mistral"], default="text",
                    help="moteur OCR servi par lire_document : text (couche PDF, défaut) | auto | paddle (self-hosted) | mistral (API, MISTRAL_API_KEY)")
    ap.add_argument("--corrections", default=None, help="JSON manuel {fichier: {date_retenue, manuel:true}} appliqué avant la pass 2")
    ap.add_argument("--sortie-pass1", default=None, help="où écrire le JSON de la pass 1 (date_retenue + écritures ref)")
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args(argv)

    with open(args.fec, "rb") as f:
        rows, err = fec_mod.parse_fec(f.read())
    if err:
        raise SystemExit(f"FEC illisible : {err}")
    fec_index = eval_pipeline.build_fec_index(rows)
    docs = eval_pipeline.discover_documents(args.docs)
    if args.limit:
        docs = docs[: args.limit]
    if not docs:
        raise SystemExit(f"Aucun PDF dans {args.docs}")

    corrections = {}
    if args.corrections and os.path.isfile(args.corrections):
        with open(args.corrections, encoding="utf-8") as f:
            corrections = json.load(f)

    mcp = McpMockClient(args.fec, args.docs, args.ocr)

    def lire_piece(d: dict) -> tuple[str, str | None, str | None]:
        """Retourne (texte_ocr, image_b64|None, ocr_error|None) pour une pièce."""
        rel = os.path.relpath(d["path"], args.docs)
        res = mcp.call_tool("lire_document", {"fichier": rel})
        if not res.get("ok"):
            return "", None, res.get("error", "erreur OCR")
        image_b64 = None
        if LLM_REGISTRY[args.llm]["multimodal"]:
            try:
                with open(d["path"], "rb") as f:
                    pages = vision.render_pdf_pages(f.read(), max_pages=1)
                image_b64 = pages[0].split(",", 1)[1] if pages else None
            except vision.VisionUnavailable as exc:
                return res.get("texte_ocr", ""), None, f"image non rendue : {exc}"
        return res.get("texte_ocr", ""), image_b64, None

    # --- étape 0 + pass 1 (sans apprentissage) ---
    pass1 = []
    for d in docs:
        date_ref, gt = date_ref_piece(fec_index, d["filename"])
        texte, image_b64, ocr_err = lire_piece(d)
        if args.llm == "mock":
            rep = llm_mock_sans_passe(texte, d["filename"])
        else:
            rep = run_llm_reel(texte, image_b64, None, d["filename"], args.llm, args.models_dir)
        extraites = eval_pipeline.normalize_extraction({"lignes": actions_vers_lignes(rep.get("actions", []))})
        mets = metriques(extraites, fec_index, d["filename"])
        pass1.append({
            "fichier": d["filename"], "client": d["client"], "annee": d["annee"],
            "date_ref_fec": date_ref, "date_retenue": rep.get("date_retenue", ""),
            "manuel": False, "ecritures_ref": gt, "metriques": mets,
            "actions": rep.get("actions", []), "ocr_error": ocr_err,
        })
    if args.sortie_pass1:
        with open(args.sortie_pass1, "w", encoding="utf-8") as f:
            json.dump(pass1, f, ensure_ascii=False, indent=2)

    # --- corrections manuelles ---
    for p in pass1:
        c = corrections.get(p["fichier"]) or corrections.get(os.path.splitext(p["fichier"])[0])
        if c:
            p["date_retenue"] = c.get("date_retenue", p["date_retenue"])
            p["manuel"] = bool(c.get("manuel", True))

    # --- pass 2 (avec apprentissage : FEC N filtré date >= date_ref) ---
    pass2 = []
    for p in pass1:
        date_ref = p["date_retenue"] or p["date_ref_fec"]
        if not date_ref:
            pass2.append({**p, "metriques": p["metriques"], "passe_servie": "", "note": "pas de date_ref"})
            continue
        res = mcp.call_tool("list_ecritures", {"date_debut": date_ref, "limit": 500})
        passe_text = res.get("fec_text", "")
        d = next(x for x in docs if x["filename"] == p["fichier"])
        texte, image_b64, ocr_err = lire_piece(d)
        if args.llm == "mock":
            rep = llm_mock_avec_passe(texte, p["fichier"], passe_text)
        else:
            rep = run_llm_reel(texte, image_b64, passe_text, p["fichier"], args.llm, args.models_dir)
        extraites = eval_pipeline.normalize_extraction({"lignes": actions_vers_lignes(rep.get("actions", []))})
        mets = metriques(extraites, fec_index, p["fichier"])
        pass2.append({**p, "date_ref_utilisee": date_ref, "passe_nb_lignes": res.get("nb_total", 0),
                      "metriques": mets, "actions": rep.get("actions", []), "passe_servie": passe_text[:4000],
                      "ocr_error": ocr_err or p.get("ocr_error")})

    mcp.close()

    s1 = score_global([p["metriques"] for p in pass1], fec_index)
    s2 = score_global([p["metriques"] for p in pass2], fec_index)
    report = {
        "fec": os.path.basename(args.fec), "docs_root": args.docs, "llm": args.llm,
        "multimodal": LLM_REGISTRY[args.llm]["multimodal"], "ocr_backend": args.ocr,
        "models_dir": args.models_dir, "llm_kind": LLM_REGISTRY[args.llm]["kind"],
        "nb_docs": len(docs), "score_pass1_sans_apprentissage": s1,
        "score_pass2_avec_passe": s2, "delta_gain_acces_passe": round(s2 - s1, 2),
        "pass1": [{k: v for k, v in p.items() if k not in ("passe_servie", "actions")} for p in pass1],
        "pass2": [{k: v for k, v in p.items() if k not in ("passe_servie", "actions")} for p in pass2],
    }
    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(f"{len(docs)} documents — llm={args.llm} (multimodal={LLM_REGISTRY[args.llm]['multimodal']}) ocr={args.ocr}")
        print(f"PASS 1 (sans apprentissage) : score={s1}/100")
        print(f"PASS 2 (avec passé FEC date>=date_ref) : score={s2}/100")
        print(f"GAIN accès au passé : {report['delta_gain_acces_passe']:+.2f} pts")
        for p in pass2:
            t = p["metriques"]["taux_champs"]
            print(f"  {p['fichier']}: exact={p['metriques']['match_exact']} compte_ok={t.get('compte')} date_ok={t.get('date')} (date_ref={p.get('date_ref_utilisee')})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
