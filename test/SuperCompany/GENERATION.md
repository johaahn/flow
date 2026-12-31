# GENERATION.md — Script de génération du jeu SuperCompany (exercice 2026)

Pipeline 100 % déterministe (seed fixe `20260101`), Python 3 standard
lib uniquement, aucune dépendance externe, aucun accès réseau.

## Commandes

```bash
cd test/SuperCompany
python3 src/make_data.py     # 1. données JSON (data/*.json)
python3 src/simulate.py      # 2. grand livre + bilan/résultat attendus (verification/)
python3 src/make_pdfs.py     # 3. 453 justificatifs PDF (output/) + index
```

Ou en une fois :

```bash
cd test/SuperCompany && python3 src/make_data.py && python3 src/simulate.py && python3 src/make_pdfs.py
```

## Étapes détaillées

### 1. `src/make_data.py` → `data/*.json`

Génère la source de vérité en JSON :

| Fichier | Contenu |
|---|---|
| `company.json` | identité SuperCompany SAS, exercice 2026, banque |
| `chart_of_accounts.json` | plan de comptes simplifié utilisé |
| `clients.json` | 50 clients (CA récurrent ajusté à 485 000 € HT/an) |
| `suppliers.json` | 10 fournisseurs (compte de charge, délai de paiement) |
| `employees.json` | 5 salariés (3 PROD, 1 COM, 1 ADM) |
| `sales_invoices.json` | 210 factures de vente (50 clients × 4 trimestres + 10 commandes spéciales = 500 000 € HT exactement) |
| `purchase_invoices.json` | 120 factures d'achat (10 fournisseurs × 12 mois) |
| `payroll.json` | 12 mois de paie (brut, cotisations 45 % patronal / 23 % salarial, net, titres-restaurant) |
| `fixed_assets.json` | 2 machines (200 000 €) + 2 véhicules (60 000 €), amortissements linéaires |
| `loan.json` | emprunt 300 000 €, 3 %, in fine 5 ans |
| `taxes.json` | CFE 1 200 €, taxe foncière 3 600 €, CVAE 0 € (sous seuil), IS 25 % |
| `other_expenses.json` | cadeaux chocolat (2 450 € HT, 6234), sortie annuelle (4 800 € HT, 6256) |
| `analytical.json` | sections PROD/COM/ADM + clés de répartition |
| `bank_operations.json` | écrit par `simulate.py` : mouvements du compte 512 |

### 2. `src/simulate.py` → `verification/` + `data/bank_operations.json`

Construit le grand livre complet (1 872 lignes, total débits = total crédits =
3 181 740,64 €), avec journaux OD/BQ/ACH/VTE/PAY/TVA, puis calcule :

- soldes par compte, **bilan** (actif = passif = 512 910,01 €),
- **compte de résultat** (CA 500 000 € HT, résultat avant IS 49 161,98 €,
  IS 12 290,50 €, **résultat net 36 871,48 €**),
- TVA mensuelle (CA3), crédit de TVA, TVA due,
- résultat analytique par section,
- mouvements bancaires (pour les relevés).

Écrit `verification/expected_results.json` (référence de vérification),
`verification/grand_livre.json` / `.csv`. Le script **échoue** si le grand
livre n'est pas équilibré ou si actif ≠ passif.

### 3. `src/make_pdfs.py` → `output/**/*.pdf`

Rendu PDF brut (writer interne, polices de base 14, aucun paquet) avec
**mise en page variée par partenaire** (seed = hash de l'id client/fournisseur) :
police, taille, couleur d'en-tête, bannière, tableau encadré, filigrane,
majuscules, format des montants et des dates — pour éprouver l'OCR/LLM.

Écrit aussi `output/INDEX.md` et `output/pieces_index.json`
(pièce → pdf → partenaire → compte → HT/TVA/TTC → journal).

## Régénérer proprement

```bash
cd test/SuperCompany
rm -rf data output verification/grand_livre.json verification/grand_livre.csv verification/expected_results.json
python3 src/make_data.py && python3 src/simulate.py && python3 src/make_pdfs.py
```

Les sorties sont identiques à chaque exécution (seed fixe).
