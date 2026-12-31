# SuperCompany SAS — Jeu de test comptable (exercice 2026)

Jeu de pièces justificatives **factices** pour valider la saisie comptable
assistée par IA (OCR/LLM) de Flow : un agent comptable saisit la comptabilité
de l'exercice 2026 « in-context » à partir des seuls PDF, puis on compare le
bilan et le compte de résultat obtenus au simulateur (`verification/expected_results.json`).

## La société (fictive)

- **SuperCompany SAS** — SIREN 842 517 936 — RCS Paris B 842 517 936
- 12 rue des Forgerons, 75011 Paris — APE 2593A
- Activité : fabrication de tubes en acier inoxydable
- Capital : 100 000 € — Effectif : **5 salariés**
- **Chiffre d'affaires 2026 : 500 000 € HT** (TVA 20 %, régime réel mensuel CA3)
- Emprunt bancaire : 300 000 € à 3 %, remboursement *in fine* sur 5 ans
- Comptabilité analytique par section : **PROD** (production), **COM** (commercial), **ADM** (administration)

## Arborescence

```
test/SuperCompany/
├── README.md                  ← ce guide
├── GENERATION.md              ← script de (re)génération complet
├── src/
│   ├── make_data.py           ← génère data/*.json (déterministe, seed fixe)
│   ├── simulate.py            ← grand livre + bilan/résultat attendus
│   └── make_pdfs.py           ← génère tous les justificatifs PDF
├── data/                      ← pièces au format JSON (source / vérité terrain)
├── output/                    ← 453 justificatifs PDF triés par répertoire
│   ├── 01_Fournisseurs/       (120 factures d'achat, 10 fournisseurs)
│   ├── 02_Clients/            (210 factures de vente, 50 clients)
│   ├── 03_Social_Paie/        (60 bulletins individuels, 12 récaps, 12 avis titres-restaurant)
│   ├── 04_Fiscal_Impots/     (12 CA3, CFE, taxe foncière, CVAE, IS, liasse bilan/résultat)
│   ├── 05_Immobilisations/    (4 factures machines/véhicules + tableau d'amortissement)
│   ├── 06_Charges_diverses/   (cadeaux chocolat clients/salariés, sortie annuelle)
│   ├── 07_Banque/             (contrat d'emprunt + 12 relevés bancaires mensuels)
│   ├── 08_Analytique/         (recap analytique annuel)
│   ├── INDEX.md               ← index des pièces
│   └── pieces_index.json      ← index machine-readable (pièce → compte → montants)
└── verification/
    ├── expected_results.json  ← bilan, compte de résultat, TVA, analytique ATTENDUS
    ├── grand_livre.json/.csv   ← grand livre de référence (1872 lignes, D=C)
    └── checklist.md           ← procédure de vérification pour l'agent comptable
```

Chaque dossier `output/NN_*` contient un `ANNOTATIONS.md` : quoi saisir,
quel compte, quelles règles fiscales.

## Points de vigilance (pièges volontaires pour l'OCR/LLM)

- **Mise en page volontairement variée** par fournisseur/client : polices
  (Helvetica/Times/Courier), tailles, couleurs, bannières, tableaux encadrés,
  filigranes, majuscules, formats de montant (`1 234,56 €` / `1234.56 EUR` /
  `1,234.56 €`) et de date (`31/03/2026` / `2026-03-31` / `31 mars 2026`).
- **Cadeaux chocolat** (compte 6234) : déductibles sous plafond de 65 € TTC
  par bénéficiaire/an ; TVA déductible car < 65 € HT.
- **Sortie annuelle** (6256) : frais de réception déductibles, TVA déductible.
- **Titres-restaurant** (6478) : seule la part employeur (50 %) est une charge.
- **CVAE 2026 = 0 €** : CA HT = 500 000 € exactement, sous le seuil de perception.
- **IS 2026** : 25 % du bénéfice, payable le 15/05/2027 → dette (compte 444) à la clôture.
- **TVA** : crédit de TVA en janvier (achat des machines), TVA due ensuite ;
  la TVA de décembre est due mais non payée à la clôture (44551).
- **Créances/dettes de clôture** : factures clients Q4 encaissées le 30/01/2027
  (411), factures fournisseurs de nov./déc. non payées (401), cotisations de
  décembre payées le 15/01/2027 (431).

## Plan de comptes utilisé (simplifié, documenté dans `data/chart_of_accounts.json`)

Classes 1, 2, 4, 5, 6, 7 du PCG — comptes usuels : 101, 12, 164, 2154, 2182,
28154, 28182, 401, 404, 411, 421, 431, 444, 44551, 44566, 44567, 44571, 486,
512, 601, 602, 6061, 6064, 6132, 6155, 616, 626, 627, 6226, 6234, 6241, 6256,
6351, 6354, 6355, 641, 645, 6478, 6611, 6811, 695, 701.

## Utilisation

1. Le comptable/expert-comptable (ou l'agent IA) saisit l'exercice 2026 dans
   Flow à partir des PDF de `output/` uniquement.
2. Il suit `verification/checklist.md`.
3. On compare bilan / compte de résultat / soldes / analytique à
   `verification/expected_results.json` (tolérance ± 0,02 € sur les totaux).

Voir `GENERATION.md` pour régénérer le jeu de données from scratch.
