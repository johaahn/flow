# Couverture mapping — liasses 2026 (EF-49 v2.92)

Toute case a un `source` : mapping solde/total/résultat/identite/option, OU saisie manuelle justifiée **et catégorisée** (`categorie` dans la spec).
Mapping par classe de comptes ET sous-comptes PCG niveau 4 (préfixes `6183*`, `6251*`…) : les lignes « détail » viennent du PCG détaillé — si les écritures sont saisies sur le sous-compte, la case est soldée (`CLASS_RULES` dans `tools/enrich_liasse_json.py`).

| Liasse | Cases | Mappées | % | détail |
|---|---|---|---|---|
| 2031 | 92 | 58 | 63% | identite=7, manuel=34, option=20, resultat=20, solde=9, total=2 |
| 2033 | 204 | 165 | 81% | identite=4, manuel=39, option=4, resultat=27, solde=104, total=26 |
| 2035 | 187 | 115 | 61% | identite=15, manuel=72, option=20, resultat=19, solde=48, total=13 |
| 2050 | 118 | 109 | 92% | manuel=9, option=1, solde=102, total=6 |
| 2051 | 45 | 37 | 82% | manuel=8, option=1, resultat=1, solde=32, total=3 |
| 2052 | 62 | 57 | 92% | manuel=5, option=1, resultat=2, solde=52, total=2 |
| 2053 | 43 | 33 | 77% | manuel=10, option=1, resultat=1, solde=30, total=1 |
| 2058A | 92 | 41 | 45% | identite=1, manuel=51, option=5, resultat=17, solde=12, total=6 |
| 2058C | 76 | 47 | 62% | identite=1, manuel=29, option=4, resultat=18, solde=18, total=6 |
| 2059G | 4 | 3 | 75% | identite=2, manuel=1, option=1 |
| 2065 | 85 | 44 | 52% | identite=11, manuel=41, option=13, resultat=14, solde=6 |
| 2072 | 196 | 117 | 60% | identite=25, manuel=79, option=6, resultat=21, solde=58, total=7 |
| 2571 | 6 | 1 | 17% | manuel=5, option=1 |
| 2572 | 1 | 0 | 0% | manuel=1 |
| 3310CA3 | 57 | 46 | 81% | manuel=11, option=21, solde=21, total=4 |

**Total : 1268 cases — 873 mappées (69%), 395 manuelles catégorisées** : identite=66, manuel=395, option=99, resultat=140, solde=492, total=76

## Catégories des cases manuelles (champ `categorie` de la spec)

| Catégorie | Nb | Signification |
|---|---|---|
| `manuel-autre` | 88 | Saisie opérateur — aucune source balance possible |
| `dispositif-fiscal` | 74 | Déduction/exonération selon art. CGI — calcul légal, justificatif requis |
| `cession-plus-values` | 74 | Calcul de plus/moins-values (cession − VNC) — pièce justificative de cession |
| `detail-analytique` | 49 | Éclatement analytique non soldable au sous-compte saisi — saisie assistée |
| `structure-participation` | 42 | Données juridiques : participations, échéances, crédit-bail, réserves réglementées |
| `option-qualitatif` | 33 | Case à cocher / info qualitative — dérivée du profil ou saisie |
| `identite-periode` | 15 | Identité/période du déclarant — profil client ou champ libre |
| `taxe-annexe` | 11 | CVAE/CFE/contribution exceptionnelle — calcul dérivé spécifique |
| `montant-annexe` | 9 | Montants déclaratifs sans compte de résultat dédié (RCM, cadeaux, fermages) |

Règles : solde=préfixes comptes PCG (classe et sous-compte), total=somme de cases, resultat=classe7−classe6, identite=profil, option=case à cocher, manuel=saisie opérateur catégorisée.

