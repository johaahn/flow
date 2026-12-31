# Checklist de vérification — agent comptable (exercice SuperCompany 2026)

Objectif : saisir la comptabilité 2026 **uniquement à partir des PDF** de
`../output/`, puis contrôler que les états produits sont conformes au
simulateur (`expected_results.json`).

## 1. Saisie

- [ ] Importer/saisir toutes les pièces de `output/` (voir `pieces_index.json`
      pour l'inventaire : 453 PDF).
- [ ] Chaque facture client → journal VTE : `411` au TTC / `701` HT / `44571` TVA.
- [ ] Chaque facture fournisseur → journal ACH : compte de charge (601, 602,
      6061, 6064, 6132, 6155, 616, 626, 6226, 6241, 6234, 6256…) au HT /
      `44566` TVA / `401` TTC.
- [ ] Encaissements clients (30 j) et paiements fournisseurs (30/45 j) →
      journal BQ sur `512`.
- [ ] Bulletins de paie × 60 + récaps × 12 → `641` brut / `431` cotisations
      salariales / `421` net / `645` cotisations patronales.
- [ ] Titres-restaurant × 12 → `6478` part employeur uniquement (50 %).
- [ ] Factures d'immobilisation × 4 → `2154` / `2182` + `44566` / `404`.
- [ ] Relevés bancaires × 12 → lettrage des mouvements `512` (contrat
      d'emprunt 300 000 € en `164`, intérêts `6611` 750 €/mois).
- [ ] CA3 × 12 → apurement `44571` / `44566`, solde en `44551` (due) ou
      `44567` (crédit). Paiement de la TVA le 20 du mois suivant.
- [ ] CFE (`6354`), taxe foncière (`6351`), CVAE 0 € (`6355`).
- [ ] Dotations mensuelles `6811` / `28154` / `28182` (tableau
      d'amortissement dans `05_Immobilisations/`).
- [ ] IS 2026 : 25 % du bénéfice → `695` / `444` (payable 15/05/2027).
- [ ] Ventilation analytique PROD / COM / ADM selon `../data/analytical.json`.

## 2. Contrôles (tolérance ± 0,02 €)

Comparer avec `expected_results.json` :

| Contrôle | Valeur attendue |
|---|---|
| Grand livre équilibré | débits = crédits = **3 306 228,14 €** (1 904 lignes) |
| Chiffre d'affaires HT (701) | **500 000,00 €** |
| Résultat avant IS | **27 631,98 €** |
| IS (695) | **6 908,00 €** |
| Résultat net (12) | **20 723,98 €** |
| Total actif = total passif | **499 330,01 €** |
| dont 411 Clients | 145 496,40 € (factures Q4 non encaissées) |
| dont 512 Banque | 93 466,16 € |
| dont 44567 Crédit de TVA | 66 867,45 € |
| dont 401 Fournisseurs | 36 102,16 € |
| dont 44551 TVA due | 19 911,87 € |
| dont 431 Organismes sociaux | 7 684,00 € |
| dont 164 Emprunt | 300 000,00 € |
| dont 444 IS à payer | 6 908,00 € |
| Immo nettes (2154+2182−28154−28182) | 193 500,00 € |
| Résultat analytique | PROD / COM / ADM = voir `expected_results.json → analytique` |

## 2bis. Contrôle TVA (alias 4455x/4456x) — à faire avant signature

- [ ] `44571` soldé à 0 ; TVA collectée = **107 000,00 €** (20 % × 500 000 € HT + cession 3 000 € + autoliquidation import 4 000 €).
- [ ] `44566` TVA déductible soldé à 0 ; `44552` TVA autoliquidée soldé à 0 (toute la TVA déductible est imputée chaque mois).
- [ ] `44551` TVA due non payée au 31/12 = **19 911,87 €** (TVA de décembre, payée le 20/01/2027).
- [ ] `44567` crédit de TVA à reporter = **66 867,45 €** (crédit de janvier lié à l'achat des machines).
- [ ] Identité : collectée − déductible = due (payée + restant dûe) − crédit de TVA.
- [ ] Cohérence CA3 mensuelles (`output/04_Fiscal_Impots/CA3-*.pdf`) avec les soldes ci-dessus.

## 2ter. Analyses de l'expert avant signature du bilan

- [ ] Grand livre équilibré (débits = crédits).
- [ ] Bilan équilibré : actif = passif = **512 910,01 €** (capitaux propres + dettes + résultat).
- [ ] Soldes tiers : `411` = 145 496,40 € (créances Q4), `401` = 36 102,16 €, `431` = 7 684,00 €.
- [ ] Banque `512` = 93 466,16 € = solde du relevé de décembre (`07_Banque/RELEVE-2026-12.pdf`).
- [ ] Immobilisations nettes = 205 000,00 € ; dotations `28154` = 36 000 € (machines 40 000 € − reprise cession 6 000 € + perceuse 2 000 €), `28182` = 16 500 € (coût d'acquisition TVA incluse).
- [ ] IS `695` = 6 908,00 €, dette `444` = 6 908,00 € ; cession `775` = 15 000 €, VNC `675` = 14 000 € ; subvention `139` = 8 000 € ; écart de change `666` = 500 € ; produits financiers `764` = 120 €.
- [ ] Résultat analytique : somme des sections PROD/COM/ADM = résultat net (20 723,98 €).

## 3. Écarts fréquents à investiguer

- [ ] Oubli de la TVA déductible sur cadeaux/sortie annuelle (factures de décembre).
- [ ] Double comptage de la part salariale des titres-restaurant.
- [ ] Dotation d'amortissement manquante ou durée erronée (machines 5 ans, véhicules 4 ans).
- [ ] TVA de décembre laissée en crédit au lieu de dette `44551`.
- [ ] Créances clients Q4 oubliées (encaissement 30/01/2027 → hors exercice).
- [ ] CVAE : vérifier que le CA HT est bien ≤ 500 000 € (CVAE = 0).
- [ ] Erreur de lecture OCR : montants au format `1234.56 EUR` ou `1,234.56 €`.
