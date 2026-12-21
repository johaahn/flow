# Options OCR / LLM pour le benchmark (EF-53 suite)

- **Statut** : v0.1 — options câblées dans `tools/benchmark_llm.py`, comparatif 2026 ci-dessous
- **Règle** : l'image n'est envoyée au LLM **que si le modèle est multimodal** (champ `multimodal` de `LLM_REGISTRY`) ; l'OCR texte est servi via le MCP mock (`lire_document`).

## Options OCR (`--ocr`, servies par `lire_document`)

| Option | Moteur | Coût | Latence | Précision FR / tableaux | Self-hosted | Cas d'usage |
|---|---|---|---|---|---|---|
| `text` (défaut) | couche texte PDF native (`app/ocr.py`) | 0 | ms | parfaite si PDF natif, **vide sur scan** | oui | PDF numériques, CI |
| `auto` | texte, repli PaddleOCR si vide | 0 | lent sur CPU | bonne | oui | mixte natif/scan |
| `paddle` | PaddleOCR (Apache 2.0, FR) | 0 | lent sur CPU, GPU rapide | bonne, tables moyennes | oui | 100 % hors ligne |
| `mistral` | **Mistral OCR API** (`mistral-ocr-latest` / OCR 4.x) | ~4 $/1000 p (2 $ batch) | ~2 s/page | très bonne, tableaux HTML, bounding boxes + confiance, 170 langues | conteneur on-prem dispo | scans, photos, volume, **hébergement UE par défaut (RGPD)** |

Alternatives documentées mais non câblées : Tesseract (fiable imprimé, tables faibles), Surya / docTR / Nanonets-OCR2 (open source récents), Azure Document Intelligence (~96 % imprimé), AWS Textract, Google Document AI. Les VLM purs (Pixtral, GPT-4o, Gemini) lisent l'image directement — c'est le rôle du `--llm`, pas de l'OCR.

## Options LLM (`--llm`, registre `LLM_REGISTRY`)

| Option | Modèle | Multimodal (image envoyée) | Où | Notes |
|---|---|---|---|---|
| `mock` (défaut) | déterministe | non | CI | teste le harnais sans réseau |
| `mistral-vlm` | `pixtral-large-latest` (API, `MISTRAL_API_KEY`) | **oui** | cloud UE | référence VLM documents |
| `mistral-text` | `mistral-large-latest` (API) | non | cloud UE | texte OCR + historique seuls |
| `smolvlm2-2b` | `HuggingFaceTB/SmolVLM2-2.2B-Instruct` | **oui** | local, ~2 Go VRAM, Apache 2.0 | DocVQA ~80 %, OCRBench ~52 % (256M) |
| `smolvlm2-500m` | `HuggingFaceTB/SmolVLM2-500M-Instruct` | **oui** | local, <1 Go VRAM | très léger |
| `smollm2-360m` | `HuggingFaceTB/SmolLM2-360M-Instruct` | **non (text-only)** | local, CPU | lit uniquement le texte OCR — sert de témoin "texte seul" |
| `qwen2.5-vl-3b` | `Qwen/Qwen2.5-VL-3B-Instruct` | **oui** | local, ~3,6 Go VRAM Q4 | très bon sur factures/documents |

Autres VLM locaux pertinents (non câblés) : moondream2 (1,8 B, le plus léger), PaddleOCR-VL-0.9B (dédié documents), Qwen3-VL, Gemma 3/4, MiniCPM-V.

## Usage

```bash
python tools/benchmark_llm.py --fec FEC_N.txt --docs data/eval --llm mistral-vlm --ocr mistral --json
python tools/benchmark_llm.py --fec FEC_N.txt --docs data/eval --llm smolvlm2-500m --ocr paddle
```

**Poids auto** : les modèles locaux (`kind: hf`) sont téléchargés automatiquement au premier run via `app.models.ensure_hf_model` (snapshot HuggingFace dans `--models-dir`, défaut `data/models` ou `FLOW_MODELS_DIR`) ; exécution ensuite 100 % locale. Les modèles `mistral-*` passent par l'API distante (`MISTRAL_API_KEY`), aucun poids local.

Le rapport indique `llm`, `multimodal`, `ocr_backend`, les scores pass 1 / pass 2 et le **delta = gain de l'accès au passé**.

## Tests

`tests/test_benchmark_llm.py` : options OCR (`text` par défaut, erreur propre `mistral` sans clé), registre multimodal, pass 1/2, corrections manuelles, métriques.
