# Exigences — TVA (vue Traitement > TVA)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-13 / V-TVA-1).

## Périmètre
Calcul de la **TVA** de la période à partir des comptes de TVA du PCG, affiché dans la
sous-section TVA et exposé en JSON.

## Exigences
- **TVA-1** — **TVA collectée** = solde des comptes 4457 (TVA collectée, ex. 445710) : crédit − débit.
  *Vérifié par* : test backend — écriture crédit 240 au 445710 → `collectee = 240`.
- **TVA-2** — **TVA déductible** = solde des comptes 4456 (TVA déductible sur ABS, ex. 44566) :
  débit − crédit. *Vérifié par* : test backend — débit 44,16 au 44566 → `deductible = 44.16`.
- **TVA-3** — **TVA à payer** = collectée − déductible ; si négatif, c'est un **crédit de TVA**
  reportable. *Vérifié par* : test backend — `a_payer = 195.84`, et cas crédit → `credit_tva`.
- **TVA-4** — La réponse expose `{collectee, deductible, a_payer, credit_tva}` (écritures validées
  uniquement, EF-8). *Vérifié par* : test backend sur les clés et valeurs JSON.

## Références officielles
- [Formulaire 3310-CA3-SD — déclaration de TVA, impots.gouv.fr](https://www.impots.gouv.fr/formulaire/3310-ca3-sd/tva-et-taxes-assimilees-regime-du-reel-normal-mini-reel) : TVA brute (collectée), TVA déductible, TVA nette à payer ou crédit de TVA à reporter.
- [Service Public Entreprendre — déclaration mensuelle/trimestrielle de TVA (n° 3310-CA3), R69331](https://entreprendre.service-public.gouv.fr/vosdroits/R69331).
- [PCG, règlement ANC n° 2014-03 (anc.gouv.fr)](https://www.anc.gouv.fr) : comptes 445 (État — TVA) : 4456 déductible, 4457 collectée.
