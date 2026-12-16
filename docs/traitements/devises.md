# Exigences — Gestion des devises étrangères (comptabilisation en EUR)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-41).

## Périmètre

Flow tient sa comptabilité en **euros** (art. L123-22 du Code de commerce : « Les documents
comptables sont établis en euros et en langue française »). Lorsqu'une facture ou un paiement
est libellé en **devise étrangère**, l'opération doit être convertie en EUR au **taux de change
à la date de l'opération** (règlement ANC n°2014-03, art. 321-1), le montant d'origine et le
taux étant conservés sur l'écriture pour le FEC et l'audit. À la clôture, les créances et
dettes en devise sont réévaluées au **cours de clôture** (art. 321-5) et les écarts latents
passés en 476/477 ; au règlement, l'écart réalisé est constaté en résultat (art. 322-1,
comptes 666/767).

Tout est fait **côté client** (IndexedDB, chiffré dans le blob de synchro — règle
« zéro connaissance serveur » EF-24) : aucun endpoint serveur métier.

## Références officielles

- [Art. L123-22 Code de commerce](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000006219327/) — documents comptables en euros.
- [Règlement ANC n°2014-03 (PCG), Titre IV](https://www.anc.gouv.fr/) — art. 321-1 (conversion au taux de la date d'opération), art. 321-5 (cours de clôture, écarts 476/477), art. 322-1 (écart au dénouement, 666/767).
- Art. 38-4 du CGI + BOFiP (BOI-BIC-CHG-50-70) — pertes latentes de change déduites extra-comptablement (réintégration fiscale de la dotation au compte 1515).
- [Art. A.47 A-1 du LPF + arrêté du 29 juillet 2013](https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000027788276) — FEC : champ 17 `Montantdevise` (numérique, à blanc si non utilisé), champ 18 `Idevise` (code ISO 4217, à blanc si non utilisé).
- [Banque de France — taux et cours](https://www.banque-france.fr/fr/statistiques/themes-statistiques-et-series-webstat-associees/taux-et-cours) — cours de référence EUR/devise, source BCE. Le cours de clôture retenu est le **dernier cours publié à la clôture de l'exercice**.

## Exigences

- **DEV-1 — Store `taux_change` côté client** : `{ id, devise (code ISO 4217, ex. USD), date (AAAA-MM-JJ), taux (nombre de EUR pour 1 unité de devise), source (texte libre, ex. « BCE 2026-12-16 »), created_at }`. Saisie manuelle via un panneau de gestion (liste + formulaire d'ajout) ; l'application reste **offline-first**, aucun appel réseau automatique. Un taux par (devise, date) — index unique. *Vérifié par* : test Vitest (ajout, unicité, lecture du taux du jour pour une devise).
- **DEV-2 — Champs devise sur les écritures et lignes proposées** : `ecritures` et `releve_lignes` gagnent `devise` (défaut `'EUR'`), `montant_devise` (défaut null), `taux_change` (défaut null). Bump de version du schéma local + migration des bases existantes (pattern EF-10) : les écritures existantes passent à `devise='EUR'`, montants null. *Vérifié par* : test de migration Vitest.
- **DEV-3 — Conversion à l'import** : dans `import-pipeline.js` (`parseFactureXXml` : `currency_code`) et `superpdp.js` (`factureVersLigne`), si la devise ≠ EUR : chaque montant HT/TVA/TTC est converti en EUR via `taux = taux_change[devise][date_facture]` (taux du jour ; à défaut saisie opérateur obligatoire avant validation) et la ligne/écriture conserve `montant_devise` (montant d'origine signé) + `taux_change` + `devise`. Formule : `montant_EUR = montant_devise × taux`. *Vérifié par* : test Vitest (facture USD → montants EUR convertis, champs devise renseignés).
- **DEV-4 — Vues** : colonnes **Devise**, **Montant devise**, **Taux** dans les grilles de lignes proposées (EF-22/EF-9) et d'écritures (EF-1) ; affichage « 1 250,00 USD (taux 1,0850 → 1 356,25 €) » ; filtre par devise dans la vue Écritures ; panneau « Taux de change » (DEV-1) accessible depuis la vue Traitement. *Vérifié par* : méta-test EF-16 + test Vitest du rendu.
- **DEV-5 — Écarts de change latents à la clôture** : bouton **« Écarts de change de clôture »** dans la vue Exercices (EF-30) : pour chaque compte auxiliaire de tiers (401 fournisseurs / 411 clients) présentant un solde non nul sur des écritures en devise ≠ EUR à la date de clôture, réévaluation au **cours de clôture** (`taux_change[devise][date_cloture]`, saisi si absent) ; l'écart latent est passé en **476** (différence de conversion — actif, perte latente) ou **477** (passif, gain latent), en contrepartie du compte de tiers, dans un journal OD avec `ecriture_num` dédié. *Vérifié par* : test Vitest (créance USD réévaluée à la baisse → écriture 476 au débit / 401 au crédit).
- **DEV-6 — Écarts de change réalisés au règlement** : au lettrage d'un paiement soldant une créance/dette en devise (art. 322-1), l'écart entre le cours de clôture (ou le taux historique de l'écriture d'origine) et le taux du règlement est constaté en résultat : **666** (perte de change, débit) / **767** (gain de change, crédit). Saisie manuelle guidée depuis la fiche du tiers (vue EF-33) tant qu'aucun workflow de lettrage automatique n'existe. *Vérifié par* : test Vitest du calcul d'écart.
- **DEV-7 — Export FEC** : lors de la génération du FEC, pour toute écriture avec `devise ≠ 'EUR'`, renseigner les champs 17 `Montantdevise` (|montant_devise|) et 18 `Idevise` (code ISO 4217) ; à blanc sinon. L'import FEC existant lit déjà ces champs (ils restent ignorés à l'insertion, DEV-8) mais ils sont désormais produits en export. *Vérifié par* : test Vitest (export FEC d'une écriture USD → Montantdevise/Idevise renseignés ; EUR → à blanc).
- **DEV-8 — Hors périmètre** : pas de récupération en ligne des cours BCE/Banque de France (offline-first) ; pas de réintégration fiscale automatique de la provision 1515 dans la liasse (hors scope EF-30, la dotation 476 reste manuelle via DEV-5) ; l'import FEC conserve son comportement actuel (Montantdevise/Idevise lus mais non insérés en base — l'EUR reste la seule monnaie stockée en débit/crédit).
