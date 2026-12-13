# Exigences — Sous-section « Documents » (pipeline OCR → LLM → brouillons)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-19).

## Périmètre
Déposer tous les documents comptables (drag & drop, sélection multi-fichiers ou répertoire),
les transformer en écritures **brouillon** via un pipeline OCR → LLM agentique.

## Exigences
- **DOC-1** — Zone de dépôt + sélection **multi-fichiers** + sélection **répertoire**
  (`webkitdirectory`) dans la sous-section « Documents » de la vue Traitement ; envoi en
  multipart (`files`) vers `POST /api/traitement/documents`. *Vérifié par* : test E2E + backend
  multi-fichiers.
- **DOC-2** — Pipeline serveur (`app/pipeline.py`) : OCR du document (couche texte d'abord,
  PaddleOCR hors ligne ensuite), puis LLM. *Vérifié par* : test avec LLM simulé.
- **DOC-3** — Le LLM pilote via **tools** : `ocr_pdf(nom_fichier)` (l'OCR est un tool appelable
  par le LLM) et `proposer_compte(label)` qui lit la table `apprentissage` (validations passées :
  fournisseur → compte + confiance). Boucle agent : le LLM émet un appel tool en JSON, le serveur
  l'exécute et renvoie le résultat, jusqu'à la réponse finale `{"lignes": [...]}`.
  *Vérifié par* : test backend — LLM simulé appelle `proposer_compte` puis renvoie les lignes.
- **DOC-4** — Résultat : lignes proposées (`releve_lignes`, statut `propose`), **aucune écriture
  en compta avant validation** opérateur (réutilise la grille/validation EF-17).
  *Vérifié par* : test — `ecritures` vide après pipeline, lignes proposées présentes avec compte
  issu du tool.
- **DOC-5** — Le LLM reste optionnel/local (FLOW_LLM_MODE=local + FLOW_LLM_MODEL, poids HF en cache) ;
  sans LLM, repli sur le parsing regex. *Vérifié par* : test du fallback.
