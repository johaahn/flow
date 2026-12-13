# Exigences — Compte de résultat (vue Traitement > Bilan)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-13 / V-BIL-2).

## Périmètre
Document comptable obligatoire récapitulant **charges (classe 6) et produits (classe 7)** de
l'exercice et dégageant le **résultat** (produits − charges). Généré au format **XML ou PDF**.

## Exigences
- **CR-1** — Le compte de résultat liste les charges (comptes de classe 6) et les produits
  (comptes de classe 7) de l'exercice, avec totaux par classe. *Vérifié par* : test backend —
  écritures 607 (charge 800) et 707 (produit 1 200) → `total_charges=800`, `total_produits=1200`.
- **CR-2** — Le **résultat** est calculé : `resultat = total_produits − total_charges`.
  *Vérifié par* : test backend — résultat = 400 dans l'exemple ci-dessus ; négatif si perte.
- **CR-3** — Formats proposés : XML (`<compteDeResultat>` avec `<charges>`, `<produits>`,
  `<resultat>`) et PDF (`%PDF`). *Vérifié par* : tests backend des deux formats.
- **CR-4** — Seules les écritures validées (EF-8) sont prises en compte. *Vérifié par* : test
  backend — écriture `brouillon` exclue du calcul.

## Références officielles
- [PCG, règlement ANC n° 2014-03 (anc.gouv.fr)](https://www.anc.gouv.fr/files/anc/files/1_Normes_fran%C3%A7aises/Reglements/2014/Reglt2014-03/Reglt%202014-03_Plan%20comptable%20general.pdf) : classe 6 = charges, classe 7 = produits, résultat de l'exercice.
- [Formulaire 2052-SD — Compte de résultat, impots.gouv.fr](https://entreprendre.service-public.gouv.fr/vosdroits/R18655) (liasse fiscale du régime réel normal BIC/IS : 2050 bilan actif, 2051 bilan passif, 2052/2053 compte de résultat) ; régime simplifié : 2033-B.
