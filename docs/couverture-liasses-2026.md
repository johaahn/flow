# Couverture mapping — liasses 2026 (EF-49 v2.90)

Toute case a un `source` : mapping solde/total/résultat/identite/option, OU saisie manuelle justifiée.
Le mapping passe par **classe de comptes** (préfixes PCG calés sur le libellé, `CLASS_RULES` dans `tools/enrich_liasse_json.py`).

| Liasse | Cases | Mappées | % | détail |
|---|---|---|---|---|
| 2031 | 88 | 47 | 53% | identite=7, manuel=41, option=20, resultat=11, solde=7, total=2 |
| 2033 | 200 | 154 | 77% | identite=4, manuel=46, option=4, resultat=16, solde=104, total=26 |
| 2035 | 183 | 89 | 49% | identite=16, manuel=94, option=20, resultat=8, solde=31, total=14 |
| 2050 | 118 | 109 | 92% | manuel=9, option=1, solde=102, total=6 |
| 2051 | 45 | 37 | 82% | manuel=8, option=1, resultat=1, solde=32, total=3 |
| 2052 | 62 | 53 | 85% | manuel=9, option=1, resultat=2, solde=48, total=2 |
| 2053 | 43 | 32 | 74% | manuel=11, option=1, resultat=1, solde=29, total=1 |
| 2058A | 92 | 38 | 41% | identite=1, manuel=54, option=5, resultat=17, solde=9, total=6 |
| 2058C | 72 | 32 | 44% | identite=1, manuel=40, option=4, resultat=7, solde=14, total=6 |
| 2059G | 4 | 3 | 75% | identite=2, manuel=1, option=1 |
| 2065 | 81 | 32 | 40% | identite=11, manuel=49, option=13, resultat=5, solde=3 |
| 2072 | 196 | 117 | 60% | identite=26, manuel=79, option=6, resultat=21, solde=57, total=7 |
| 2571 | 6 | 1 | 17% | manuel=5, option=1 |
| 2572 | 1 | 0 | 0% | manuel=1 |
| 3310CA3 | 57 | 43 | 75% | manuel=14, option=21, solde=18, total=4 |

**Total : 1248 cases — 787 mappées (63%), 461 manuelles justifiées** : identite=68, manuel=461, option=99, resultat=89, solde=454, total=77

Règles : solde=préfixes comptes PCG, total=somme de cases, resultat=classe7−classe6, identite=profil client, option=case à cocher, manuel=saisie opérateur (hors balance : identité, options, références légales).

