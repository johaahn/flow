# Exigences — Plaquette (bilan actif / passif + compte de résultat)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-13 / V-BIL-3).
La « plaquette » est le **dossier de comptes annuels** remis à l'administration : bilan (actif +
passif) et compte de résultat, formant « un tout indissociable ».

## Périmètre
Document unique généré au format **XML ou PDF** contenant les trois blocs : **actif**, **passif**,
**compte de résultat**.

## Exigences
- **PL-1** — Le document contient le bloc **actif** : comptes d'actif (classes 2 immobilisations,
  3 stocks, 4 comptes de tiers débiteurs, 5 disponibilités), avec soldes débiteurs nets.
  *Vérifié par* : test backend — compte 512 solde 50 000 → actif contient 512 pour 50 000.
- **PL-2** — Le document contient le bloc **passif** : capitaux propres (classe 1) et dettes
  (comptes de classe 4 à solde créditeur), avec le résultat de l'exercice intégré aux capitaux
  propres. *Vérifié par* : test backend — compte 101 300 capital 50 000 présent au passif.
- **PL-3** — Le document contient le bloc **compte de résultat** (charges classe 6, produits
  classe 7, résultat) identique au document compte de résultat autonome (CR-1 à CR-3).
  *Vérifié par* : test backend — présence des trois blocs dans la plaquette XML/PDF.
- **PL-4** — **Contrôle d'équilibre** : total actif = total passif (le résultat équilibre le bilan).
  *Vérifié par* : test backend — `total_actif == total_passif` sur un jeu d'écritures équilibré.
- **PL-5** — Formats XML et PDF proposés. *Vérifié par* : tests backend `?format=xml` / `?format=pdf`.

## Références officielles
- [Liasse fiscale du régime réel normal (BIC/IS) — impots.gouv.fr / service-public.fr R18655](https://entreprendre.service-public.gouv.fr/vosdroits/R18655) : formulaires **2050-SD** (bilan actif), **2051-SD** (bilan passif), **2052/2053-SD** (compte de résultat), 2054 et suivants (annexes).
- [Formulaire 2050 — Bilan actif (PDF officiel, impots.gouv.fr)](https://www.impots.gouv.fr/sites/default/files/formulaires/2050-liasse/2026/2050-liasse_5320.pdf).
- [PCG, règlement ANC n° 2014-03 (anc.gouv.fr)](https://www.anc.gouv.fr/files/anc/files/1_Normes_fran%C3%A7aises/Reglements/2014/Reglt2014-03/Reglt%202014-03_Plan%20comptable%20general.pdf) : « le bilan décrit séparément les éléments actifs et passifs » ; bilan, compte de résultat et annexe forment un tout indissociable.
- [Code de commerce, art. L123-12 — Légifrance](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006219304) : comptes annuels établis à la clôture au vu des enregistrements et de l'inventaire.
