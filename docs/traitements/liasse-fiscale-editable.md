# Exigences — Liasse fiscale éditable (vue IHM) et gestion des exercices (EF-28)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md).

## 1. Liasse fiscale éditable dans l'IHM

### Périmètre
Sous-onglet **« Liasse fiscale »** de la vue Traitement. La liasse est générée à partir des
écritures validées de **l'exercice actif**, selon le **type de société** du client (base users) :

| Type de société | Formulaires générés |
|---|---|
| `SCI_IR` | 2072-S (cadres R1–R5) + annexe 2072-S-A1 (lignes 5–23) |
| `SCI_IS` | 2065 + 2050/2051/2052/2053 (réel normal) |
| `SAS_IS` | 2065 + 2050/2051/2052/2053 (réel normal) |

### Exigences
- **LF-1** — La vue affiche une grille fidèle au visuel des formulaires PDF : chaque ligne
  = **code de case** (ex. `FL`, `AA`, `R1`), **libellé officiel**, **montant éditable** (champ number).
  *Vérifié par* : test backend (XML généré contient les attributs `code`/`libelle`/`montant`) +
  test IHM (chaque case a un input `.montant-input` avec `data-case`).
- **LF-2** — Bouton **« Générer »** : régénère le XML depuis les écritures de l'exercice actif
  (écrase les valeurs éditées non sauvegardées). *Vérifié par* : `GET /api/liasses/<cerfa>`.
- **LF-3** — Bouton **« Sauvegarder »** : persiste le XML édité dans la table `liasses`
  (clé `exercice_id` + `cerfa`) côté serveur, comme les écritures. *Vérifié par* :
  `POST /api/liasses/<cerfa>/sauvegarder` puis `GET /api/liasses/<cerfa>` renvoie le XML modifié.
- **LF-4** — Bouton **« Transmettre (EDI) »** : envoie le XML édité via Teledec (même flux que
  la vue Cerfa & EDI). *Vérifié par* : test avec client Teledec simulé.
- **LF-5** — Bouton **« XML »** : télécharge le XML courant (édité ou généré).
- **LF-6** — Conversion **PDF → XML** : un PDF de liasse uploadé est converti en XML structuré
  (OCR couche texte puis PaddleOCR hors ligne ; parsing regex déterministe, ou LLM si
  `FLOW_LLM_MODEL`/`FLOW_LLM_ENDPOINT` configuré). *Vérifié par* : `POST /api/liasse/pdf-to-xml`
  + test unitaire `_parse_cases_regex`.

### Nomenclature des cases
Source : [data.gouv.fr — nomenclature fiscale du compte de résultat](https://www.data.gouv.fr/datasets/nomenclature-fiscale-du-compte-de-resultat/)
(Open License v2.0) + formulaires officiels DGFiP (2050-LIASSE, 2065-SD, 2072-S-SD millésime 2026).
Module : `app/nomenclature.py`.

## 2. Gestion des exercices (EF-28)

### Règles métier
- **EX-1** — Un client a **un seul exercice ouvert** à la fois, avec `date_debut` et `date_fin`.
  *Vérifié par* : `POST /api/exercices/creer` refuse si un exercice est ouvert (400).
- **EX-2** — Toute écriture dont la date est hors du range de l'exercice actif passe en
  statut **`erreur`** et est exclue des traitements (grand livre, bilan, liasse, IS, TVA ne lisent
  que les écritures `valide` de l'exercice actif). *Vérifié par* : test `test_ecriture_hors_range_en_erreur`
  + `test_traitement_filtre_exercice_actif`.
- **EX-3** — **Clôture** : bouton « Clôturer l'exercice » (vue Traitement). L'exercice passe en
  statut `cloture` ; **plus aucune modification d'écriture n'est possible** (sync refuse les
  ops écriture → 403). Refus si des écritures sont en erreur. *Vérifié par* : `test_cloturer_et_reouvrir`.
- **EX-4** — **Ré-ouverture** : réservée au rôle **administrateur** (`POST /api/exercices/<id>/reouvrir`).
  *Vérifié par* : test avec rôle admin (premier inscrit) vs refus 403 pour les autres rôles.
- **EX-5** — **Nouvel exercice** : bouton « Exercice suivant + écritures d'ouverture » crée
  l'exercice suivant (lendemain de la fin du précédent) et génère les **écritures d'ouverture**
  (journal `AN`, report des soldes des comptes de bilan classes 1–5). *Vérifié par* :
  `test_exercice_suivant_et_ouvertures`.
- **EX-6** — Les liasses sont sauvegardées **par exercice** (table `liasses`, un fichier logique
  par exercice et client côté serveur). *Vérifié par* : `test_liasse_sauvegardee`.

### Schéma (v9)
- `exercices.statut` (`'ouvert'`/`'cloture'`), `exercices.cloture_at`
- `liasses` (`exercice_id`, `type_societe`, `cerfa`, `xml`, `updated_at`, UNIQUE(exercice_id, cerfa))

## 3. Tests
- `tests/test_exercices.py` — 8 tests (création, actif, hors range, clôture/réouverture, ouvertures, liasse sauvegardée, filtre traitement)
- `tests/test_liasse_fiscale.py` — 9 tests (XML SCI_IR / IS, dispatch, API, nomenclature, parsing PDF, données MIT)
- Données de référence : `tests/data/123456789FEC20500930.txt` + `expected.csv` issus de
  [neolegal-fr/fec-reader](https://github.com/neolegal-fr/fec-reader) (**licence MIT**).
