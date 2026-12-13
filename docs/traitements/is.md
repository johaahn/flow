# Exigences — Impôt sur les sociétés (vue Traitement > IS)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-13 / V-IS-1).

## Périmètre
Calcul de l'**IS** à partir du résultat comptable de l'exercice (produits classe 7 − charges
classe 6), affiché dans la sous-section IS et exposé en JSON.

## Exigences
- **IS-1** — `benefice = total_produits − total_charges` (écritures validées uniquement, EF-8).
  *Vérifié par* : test backend — `GET /api/traitement/is` renvoie le bénéfice exact.
- **IS-2** — `is = 0` si déficit (bénéfice ≤ 0). *Vérifié par* : test backend avec charges > produits.
- **IS-3** — Taux normal **25 %** ; taux réduit **15 %** sur les 42 500 premiers euros de bénéfice
  (conditions PME, art. 219 I-b CGI) : `is = 15% × min(benefice, 42500) + 25% × max(0, benefice − 42500)`.
  *Vérifié par* : test backend — bénéfice 66 800 € → IS = 6 375 + 6 075 = 12 450 €.
- **IS-4** — La réponse expose `{benefice, taux_normal, taux_reduit, seuil_taux_reduit, is}`.
  *Vérifié par* : test backend sur les clés JSON.

## Références officielles
- [Formulaire 2065-SD — déclaration de résultat à l'IS, impots.gouv.fr](https://www.impots.gouv.fr/formulaire/2065-sd) avec tableaux annexes 2050 à 2059 (dont **2058-A** : passage du résultat comptable au résultat fiscal).
- Taux : **25 %** normal, **15 %** PME sur 42 500 € (art. 219 I-b du CGI) — [BOFiP / impots.gouv.fr, liasse fiscale BIC/IS](https://entreprendre.service-public.gouv.fr/vosdroits/R18655).
