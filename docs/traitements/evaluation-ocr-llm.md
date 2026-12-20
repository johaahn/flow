# Évaluation du pipeline OCR+LLM multimodal (EF-52)

- **Statut** : v0.1 — spec + outils livrés, évaluation grandeur nature à mener
- **Périmètre** : mesurer la qualité d'extraction de documents comptables (factures, notes de frais, relevés) par le pipeline serveur, contre un FEC validé par l'expert-comptable.

## Règle d'architecture (rappel)

Zéro connaissance serveur : le pipeline vit dans un **proxy zéro rétention** (`POST /api/documents/extract`, `app/vision.py`) — aucune donnée n'est écrite côté serveur. L'évaluation est un **script autonome hors ligne** (`tools/eval_pipeline.py`, convention EF-27 v2.15) : aucune route `/api/*` métier en Python.

## Pipeline évalué

```
PDF/image ──► [OCR optionnel] ──► texte OCR ──┐
     │                                      ▼
     └──► raster pages (pymupdf, 150 dpi) ─► LLM multimodal (image + texte OCR) ──► JSON structuré
```

- `ocr=on` (défaut) : le LLM reçoit **l'image + le texte OCR** — le texte ancre les chiffres (montants, SIRET, IBAN), l'image valide visuellement → moins d'hallucinations.
- `ocr=off` : VLM pur (image seule) — requiert un backend VLM.

## Backends (variables d'environnement serveur)

| Backend | OCR | LLM | Config |
|---|---|---|---|
| local (défaut, hors ligne) | couche texte PDF, repli PaddleOCR | llama.cpp + GGUF local | `FLOW_LLM_MODEL`, `pip install paddleocr pymupdf llama-cpp-python` |
| mistral (API) | `POST /v1/ocr` (`mistral-ocr-latest`) | chat completions VLM (`pixtral-large-latest`) | `MISTRAL_API_KEY`, `FLOW_LLM_BACKEND=mistral`, `FLOW_OCR_BACKEND=mistral` |
| mock (CI/tests) | couche texte seule | déterministe (regex + `releve.parse_releve`) | `--backend mock` côté outil d'évaluation |

Sélection : `FLOW_OCR_BACKEND=auto|paddle|mistral`, `FLOW_LLM_BACKEND=local|endpoint|mistral`. Aucune dépendance externe ajoutée à `requirements.txt` (appels `urllib`).

## Corpus d'évaluation

```
<docs>/<client>/<annee>/*.pdf      ex. data/eval/ACME/2026/FACT001.pdf
FEC expert                         PieceRef = nom du fichier PDF (convention EF-21)
```

## Commande

```bash
python tools/eval_pipeline.py --fec <FEC.txt> --docs data/eval \
    [--backend auto|mistral|mock] [--ocr on|off] [--limit N] [--json]
```

## Métriques et score

- Matching ligne extraite ↔ ligne FEC : d'abord par **PieceRef = nom de fichier**, sinon par (date, montant) global ; comparaison en **valeur absolue** (débit/credit vs charge).
- `match_exact` = date + montant ; `match_partiel` = montant seul ; `faux_positifs` = sans correspondance.
- `precision` = exact/extraites, `recall` = lignes FEC couvertes / lignes FEC, `F1`.
- `champ_accuracy` : date, montant, compte (quand le pipeline propose un compte).
- **score_global = 100 × (0,5 × F1 + 0,5 × couverture_docs)**, couverture_docs = documents avec ≥1 match / documents dont le PieceRef existe dans le FEC.

## Critères de réussite (à confirmer avec l'expert)

- score_global ≥ 90 sur le corpus client réel (factures + notes de frais + relevés) ;
- `champ_accuracy.montant` = 1.0 (aucune erreur de montant tolérée en compta) ;
- écart OCR on/off mesuré pour décider du mode par défaut.

## Tests

`tests/test_eval_pipeline.py` — 12 tests hors ligne (PDF généré à la volée, backend mock, erreurs de config sans clé API, route proxy avec `extract_document` mocké) : `python -m pytest tests/ -q` → 65/65.
