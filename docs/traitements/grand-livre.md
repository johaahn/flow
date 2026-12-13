# Exigences — Grand livre (vue Traitement > Bilan)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-13 / V-BIL-1).

## Périmètre
Document comptable obligatoire listant **toutes les écritures de l'exercice regroupées par
compte**, avec le solde de chaque compte. Généré au format **XML ou PDF**.

## Exigences
- **GL-1** — Le grand livre contient, pour chaque compte utilisé : numéro, libellé, et la liste
  de ses écritures (date, code journal, numéro d'écriture, libellé, référence de pièce, débit,
  crédit) triées par date. *Vérifié par* : test backend — `GET /api/traitement/grand-livre?format=xml`
  renvoie un XML dont chaque `<compte>` contient ses `<ecriture>`.
- **GL-2** — Chaque compte affiche son **solde** (débit − crédit) en fin de liste.
  *Vérifié par* : test backend — solde d'un compte 707 avec un crédit de 1 200 = −1 200.
- **GL-3** — Le total des débits égale le total des crédits sur l'ensemble du document.
  *Vérifié par* : test backend — somme des débits == somme des crédits.
- **GL-4** — Formats proposés : XML (structure `<grandLivre><compte>…`) et PDF (contenu commençant
  par `%PDF`). *Vérifié par* : test backend `?format=pdf` → octets `%PDF` ; `?format=xml` → XML parsable.
- **GL-5** — Seules les écritures **validées** (état `valide`, EF-8) figurent dans le grand livre
  définitif ; les brouillons sont exclus. *Vérifié par* : test backend — écriture `brouillon` absente,
  `valide` présente.

## Références officielles
- [Code de commerce, art. L123-12 — Légifrance](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006219304) : inventaire annuel et comptes annuels au vu des enregistrements comptables.
- [PCG, règlement ANC n° 2014-03 (anc.gouv.fr)](https://www.anc.gouv.fr/files/anc/files/1_Normes_fran%C3%A7aises/Reglements/2014/Reglt2014-03/Reglt%202014-03_Plan%20comptable%20general.pdf) : art. 921-1 à 921-7 — livre-journal, grand livre, enregistrement de toutes les opérations ; art. 921-3 — irréversibilité des écritures validées.
- [BOFiP BOI-BIC-DECLA-30-10-20-40](https://bofip.impots.gouv.fr/bofip/2899-PGP.html/identifiant=BOI-BIC-DECLA-30-10-20-40-20180720) : grand livre, centralisation au moins mensuelle des écritures auxiliaires, conservation 10 ans (art. L123-22 C. com.).
