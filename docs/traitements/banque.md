# Exigences — Section Banque (vue Traitement > Banque)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-17).

## Périmètre
Alimenter la comptabilité depuis un relevé bancaire PDF (un PDF par mois sur un partage Google
Drive), par **OCR serveur**, en proposant des **écritures brouillon** apprises des validations
passées, éditables dans la vue.

## Exigences
- **BQ-1** — Deux modes d'accès au relevé : **import par API** (`POST /api/banque/importer`,
  API à définir ultérieurement → 501) et **OCR de PDF du partage Drive**
  (`GET /api/banque/releves` liste les PDF ; méthodologie d'accès au Drive à trancher : drive du
  client ou de l'expert-comptable — isolée dans `app/drive.py`, 501 tant que non définie).
  *Vérifié par* : tests backend — 501 tant que non configuré.
- **BQ-2** — L'**OCR/extraction est faite côté serveur** (`app/ocr.py`) : `POST /api/banque/ocr`
  (upload PDF ou nom de relevé Drive) renvoie les lignes extraites
  `{date, libelle, montant}` parsées depuis le texte du PDF. *Vérifié par* : test backend avec un
  PDF texte généré → lignes exactes.
- **BQ-3** — Chaque ligne extraite est proposée comme **écriture brouillon** (`etat='brouillon'`)
  avec un **compte proposé probabiliste** : table d'apprentissage
  (libellé normalisé → compte, compteur de validations) ; le compte proposé est celui de confiance
  maximale (fréquence), affiché avec sa confiance. *Vérifié par* : test — après 3 validations
  « FOURNISSEUR X » → compte 607, une nouvelle ligne « FOURNISSEUR X » propose 607 avec
  confiance 3/3.
- **BQ-4** — La **validation** d'une ligne (`POST /api/banque/lignes/<id>/valider`) passe
  l'écriture en `valide`, applique le compte choisi et **enregistre l'apprentissage**.
  *Vérifié par* : test backend — etat devient `valide`, apprentissage incrémenté.
- **BQ-5** — Les lignes proposées sont **éditables dans la vue** (grille EF-9 : date, libellé,
  montant, compte) via `POST /api/banque/lignes/<id>/update`, comme la vue Comptes.
  *Vérifié par* : test backend d'update + test E2E de la grille.
- **BQ-6** — Le libellé brut est conservé et la normalisation (casse/accents) est utilisée pour
  l'apprentissage. *Vérifié par* : test unitaire de `label_norm`.

## Références
- OCR serveur : extraction de la couche texte des PDF (les PDF scannés nécessiteront le moteur OCR
  de l'API à définir ultérieurement).
- Google Drive API (partagé client / expert-comptable) : méthodologie à définir — isolée dans
  `app/drive.py`.
