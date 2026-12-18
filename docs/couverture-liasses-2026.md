# Couverture mapping — liasses 2026 (EF-49 v2.91)

Toute case a un `source` : mapping solde/total/résultat/identite/option, OU saisie manuelle justifiée **et catégorisée** (`categorie` dans la spec, pour le traitement ultérieur).
Mapping par classe de comptes (préfixes PCG, `CLASS_RULES` dans `tools/enrich_liasse_json.py`).

| Liasse | Cases | Mappées | % | détail |
|---|---|---|---|---|
| 2031 | 91 | 55 | 60% | identite=7, manuel=36, option=20, resultat=19, solde=7, total=2 |
| 2033 | 203 | 164 | 81% | identite=4, manuel=39, option=4, resultat=26, solde=104, total=26 |
| 2035 | 186 | 99 | 53% | identite=16, manuel=87, option=20, resultat=18, solde=31, total=14 |
| 2050 | 118 | 109 | 92% | manuel=9, option=1, solde=102, total=6 |
| 2051 | 45 | 37 | 82% | manuel=8, option=1, resultat=1, solde=32, total=3 |
| 2052 | 62 | 53 | 85% | manuel=9, option=1, resultat=2, solde=48, total=2 |
| 2053 | 43 | 32 | 74% | manuel=11, option=1, resultat=1, solde=29, total=1 |
| 2058A | 92 | 41 | 45% | identite=1, manuel=51, option=5, resultat=17, solde=12, total=6 |
| 2058C | 75 | 43 | 57% | identite=1, manuel=32, option=4, resultat=17, solde=15, total=6 |
| 2059G | 4 | 3 | 75% | identite=2, manuel=1, option=1 |
| 2065 | 84 | 40 | 48% | identite=11, manuel=44, option=13, resultat=13, solde=3 |
| 2072 | 196 | 117 | 60% | identite=26, manuel=79, option=6, resultat=21, solde=57, total=7 |
| 2571 | 6 | 1 | 17% | manuel=5, option=1 |
| 2572 | 1 | 0 | 0% | manuel=1 |
| 3310CA3 | 57 | 43 | 75% | manuel=14, option=21, solde=18, total=4 |

**Total : 1263 cases — 837 mappées (66%), 426 manuelles catégorisées** : identite=68, manuel=426, option=99, resultat=135, solde=458, total=77

## Catégories des cases manuelles (champ `categorie` de la spec)

| Catégorie | Nb | Signification |
|---|---|---|
| `manuel-autre` | 92 | Saisie opérateur — aucune source balance possible |
| `cession-plus-values` | 78 | Calcul de plus/moins-values (cession − VNC) — pièce justificative de cession |
| `dispositif-fiscal` | 74 | Déduction/exonération selon art. CGI — calcul légal, justificatif requis |
| `detail-analytique` | 69 | Éclatement d'un compte de charge/produit en sous-lignes (ventilation analytique/géographique) — saisie assistée |
| `structure-participation` | 42 | Données juridiques : participations, échéances, crédit-bail, réserves réglementées |
| `option-qualitatif` | 33 | Case à cocher / info qualitative — dérivée du profil ou saisie |
| `identite-periode` | 15 | Identité/période du déclarant — profil client ou champ libre |
| `montant-annexe` | 12 | Montants déclaratifs sans compte de résultat dédié (RCM, cadeaux, fermages) |
| `taxe-annexe` | 11 | CVAE/CFE/contribution exceptionnelle — calcul dérivé spécifique |

Règles : solde=préfixes comptes PCG, total=somme de cases, resultat=classe7−classe6, identite=profil, option=case à cocher, manuel=saisie opérateur catégorisée.

