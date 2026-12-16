# Exigences — Section Banque : transformation de PDF en écritures à valider

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-17, revu v1.6 :
plus de Drive ni d'import API — l'utilisateur insère lui-même les PDF).

## Périmètre
Vue permettant de transformer un ou plusieurs **PDF de relevé bancaire** (sélection multiple ou
drag & drop) en une **liste d'écritures proposées**, à **valider par l'opérateur avant insertion
en comptabilité**. OCR/extraction côté serveur.

## Exigences
- **BQ-1** — La sous-section Banque offre une **zone de dépôt** (drag & drop) et un sélecteur
  de fichiers **multiple** (`<input type="file" multiple accept="application/pdf">`) ; chaque PDF
  est envoyé à `POST /api/banque/ocr` (champ `files`, plusieurs fichiers possibles).
  *Vérifié par* : test E2E (drop de 2 PDF) + test backend multi-fichiers.
- **BQ-2** — L'**extraction est faite côté serveur** (`app/ocr.py`) ; chaque PDF produit des
  lignes `{date, libelle, montant}` parsées depuis le texte. *Vérifié par* : test backend —
  PDF texte généré → lignes exactes, aucun lien Drive.
- **BQ-3** — L'OCR **ne crée aucune écriture** : il crée des `releve_lignes` au statut `propose`,
  avec **compte proposé probabiliste** (table `apprentissage` : libellé normalisé → compte,
  fréquence = confiance). *Vérifié par* : test — après OCR, `ecritures` reste vide, lignes proposées présentes.
- **BQ-4** — La **validation** par l'opérateur (`POST /api/banque/lignes/<id>/valider`) **insère
  l'écriture en comptabilité** (`etat='brouillon'`, éditable ensuite) et enregistre l'apprentissage.
  *Vérifié par* : test backend — écriture créée à la validation, apprentissage incrémenté.
- **BQ-5** — Les lignes proposées sont **éditables dans la vue** (grille EF-9 : date, libellé,
  montant, compte) via `POST /api/banque/lignes/<id>/update`, avant validation.
  *Vérifié par* : test backend + E2E.
- **BQ-6** — Le libellé est normalisé (casse/accents) pour l'apprentissage, puis comparé
  **exactement**, avec en repli un **matching flou par tokens** (chiffres/ponctuation/stop-words
  ignorés, Jaccard + ratio de séquence, seuil 0.5) — cf. **EF-43**. *Vérifié par* : tests
  unitaires de `label_norm` / `label_tokens` (`tests/test_releve_matching.py`).
- **BQ-7** — **Post-traitement LLM optionnel** après OCR : le parsing regex reste la voie
  principale (déterministe, gratuite) ; si le texte OCR est trop bruité (aucune ligne reconnue),
  un appel LLM (`app/llm.py`) peut extraire les lignes structurées `{date, libelle, montant}`
  en JSON. Deux modes sans API externe : endpoint (`FLOW_LLM_ENDPOINT`, ex. Ollama local) ou
  **modèle local embarqué** (`FLOW_LLM_MODE=local` + `FLOW_LLM_MODEL`) : chemin de fichier GGUF ou
  **repo Hugging Face** (ex. `Qwen/Qwen2.5-1.5B-Instruct-GGUF`) dont les poids sont téléchargés
  une fois par `huggingface_hub` puis mis en cache local — l'inférence reste ensuite 100 %
  hors ligne via llama.cpp. Sans LLM configuré, le comportement reste purement regex.
  *Vérifié par* : tests backend avec LLM simulé (monkeypatch), HF simulé et fallback sans LLM.
