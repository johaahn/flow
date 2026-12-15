# Installation des modèles IA (OCR / LLM)

Les poids des modèles ne sont **pas embarqués** dans l'application : ils sont installés
une fois sur le poste, à l'installation (procédure manuelle), puis l'application
fonctionne **100 % hors ligne**.

## 1. Dépendances Python

```bash
pip install -r requirements.txt
pip install paddleocr pymupdf llama-cpp-python huggingface_hub
```

- `paddleocr` + `pymupdf` : OCR hors ligne des PDF scannés (`app/ocr.py`)
- `llama-cpp-python` : inférence LLM locale (`app/llm.py`)
- `huggingface_hub` : téléchargement des poids

## 2. Poids des modèles

```bash
python tools/install-models.py            # télécharge LLM + OCR dans data/models/
# ou individuellement :
python tools/install-models.py --only llm
python tools/install-models.py --only ocr
```

Équivalent manuel (Hugging Face) :

```bash
huggingface-cli download TheBloke/Mistral-7B-Instruct-v0.2-GGUF mistral-7b-instruct-v0.2.Q4_K_M.gguf --local-dir data/models/llm
huggingface-cli download PaddlePaddle/PaddleOCR inference.pdmodel inference.pdiparams --local-dir data/models/ocr
```

## 3. Variables d'environnement (optionnel)

| Variable | Rôle |
|---|---|
| `FLOW_LLM_MODE=local` / `endpoint` | mode LLM (défaut `local` si `FLOW_LLM_MODEL` défini) |
| `FLOW_LLM_MODEL=/chemin/modele.gguf` | chemin local du GGUF (sinon repo HF) |
| `FLOW_LLM_ENDPOINT=http://127.0.0.1:11434` | endpoint Ollama si mode `endpoint` |
| `FLOW_LLM_MODEL_FILE=qwen2.5-1.5b-instruct-q4_k_m.gguf` | fichier à télécharger dans le repo HF |

## 4. Vérification hors ligne

Sans aucune connexion réseau, avec les poids installés :

- `POST /api/banque/ocr` (PDF de relevé) → lignes reconnues
- `POST /api/liasse/pdf-to-xml` (liasse scannée) → XML structuré

Si un poids manque, ces endpoints répondent **501** avec le message indiquant
d'installer le modèle (voir cette procédure).
