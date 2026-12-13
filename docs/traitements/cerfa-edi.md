# Exigences — Cerfa & transmission EDI (vue dédiée, accessible depuis Traitement)

Document fils de [l'exigence principale](../exigences-edition-ecritures.md) (EF-14).

## Périmètre
Vue « Cerfa & EDI » listant les cerfa générés depuis la base du client connecté (bilan, IS, TVA),
avec téléchargement **XML ou PDF** et bouton **« Transmettre (EDI) »** par cerfa. Un module Python
dédié par domaine : `app/liasse.py`, `app/impot_societes.py`, `app/tva.py`.

## Exigences
- **CE-1** — La vue « Cerfa & EDI » est accessible depuis la vue Traitement (bouton dédié) et liste
  les cerfa disponibles : **liasse (bilan 2050/2051 + compte de résultat 2052)**, **IS (2065)**,
  **TVA (3310-CA3)**, chacun avec les deux formats XML/PDF. *Vérifié par* : test E2E (présence des
  3 cerfa × 2 formats) + tests backend `GET /api/cerfa/<type>?format=xml|pdf`.
- **CE-2** — Chaque cerfa est généré par **son module dédié** : liasse → `app/liasse.py`,
  IS → `app/impot_societes.py`, TVA → `app/tva.py`. *Vérifié par* : revue de code + tests
  unitaires par module (import isolé de chaque module).
- **CE-3** — `POST /api/cerfa/<type>/transmettre` génère le message EDI (XML du cerfa) et le
  transmet via **Teledec** (`app/teledec.py`) ; la réponse est un **accusé de réception**
  `{id_transmission, date, cerfa, statut}` ; la transmission est enregistrée et listée via
  `GET /api/cerfa/transmissions`. Tant que l'**API Teledec n'est pas fournie**, l'endpoint renvoie
  un statut « Teledec non configuré » (HTTP 502) et rien n'est enregistré.
  *Vérifié par* : test backend — POST sans API Teledec → 502 « non configuré » ; avec client
  Teledec simulé (monkeypatch) → accusé renvoyé et listé par GET.
- **CE-4** — Le message EDI transmis est le XML du cerfa (structure `<cerfa type="...">` avec les
  montants clés : bilan actif/passif, résultat, IS, TVA collectée/déductible/à payer).
  *Vérifié par* : test backend — le XML émis contient les montants attendus.
- **CE-5** — La vue affiche l'historique des transmissions (cerfa, date, identifiant, statut).
  *Vérifié par* : test E2E + backend (liste non vide après une transmission).

## Références officielles
- [Téléprocédures EFI ou EDI — impots.gouv.fr](https://www.impots.gouv.fr/professionnel/teleprocedures-efi-ou-edi) : la liasse de résultats IS (2065) des régimes réels doit être transmise par EDI ; liste des partenaires EDI agréés.
- [Guide EDI-TVA et paiement (impots.gouv.fr)](https://www.impots.gouv.fr/sites/default/files/media/1_metier/3_partenaire/edi/cdc_edi_paye/volume_ii_commun_-_edi_-_tva_et_paiement_-_2021_-_version_1.pdf) : déclaration TVA 3310/CA3 en mode EDI.
- [Service Public — EDI ou EFI pour les déclarations professionnelles, F23543](https://entreprendre.service-public.gouv.fr/vosdroits/F23543).
- **Teledec** : partenaire EDI agréé impots.gouv.fr (liste des partenaires EDI sur la page téléprocédures) ; API de transmission fournie ultérieurement, encapsulée dans `app/teledec.py`.
- Formulaires : 2050/2051 (bilan), 2052/2053 (compte de résultat), 2065 (IS), 3310-CA3-SD (TVA) — [impots.gouv.fr](https://www.impots.gouv.fr).
