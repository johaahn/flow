# Document d'exigences — Édition des écritures (Flow)

- **Statut** : amorcé (v0.1) — document vivant, à mettre à jour à chaque évolution du projet
- **Date de création** : 2026-12-13
- **Périmètre** : onglet « Écritures » de l'interface web (édition, multi-fenêtres, filtres, recherche progressive)

## Historique des versions

| Version | Date | Auteur | Changements |
|---|---|---|---|
| 0.1 | 2026-12-13 | Flow | Amorce : périmètre, EF-1 à EF-5, règles de gestion, critères d'acceptation |

## 1. Contexte

Flow est une application comptable Flask « offline-first » : les écritures sont saisies
localement (IndexedDB), mises en file sous forme de **blocs de changement** et synchronisées
vers le serveur (`POST /api/sync`) à la reconnexion. Aujourd'hui, l'onglet « Écritures »
permet seulement d'ajouter et de supprimer des écritures.

## 2. Objectifs

Rendre l'onglet « Écritures » pleinement éditable et utilisable simultanément depuis
plusieurs fenêtres/onglets, avec filtres et recherche progressive.

## 3. Exigences fonctionnelles

### EF-1 — Tous les champs des écritures sont éditables
- Chaque cellule de la liste des écritures est éditable : **date, journal, compte, libellé, débit, crédit**.
- L'édition se déclenche au clic (ou double-clic) sur la cellule ; la validation se fait par `Entrée` ou perte de focus, l'annulation par `Échap`.
- Validation à la saisie : date valide, débit/crédit numériques ≥ 0, libellé non vide.
- Une édition validée produit un bloc de changement `update_ecriture` mis en file locale puis synchronisé (comportement existant du pipeline de sync).

### EF-2 — Synchronisation multi-fenêtres
- Toute modification effectuée dans une fenêtre/onglet doit être **reçue et affichée** dans toutes les autres fenêtres ouvertes sur le même compte (même navigateur, même profil).
- Mécanisme prévu : `BroadcastChannel` (API web) avec repli sur l'événement `storage` ; les mises à jour reçues rafraîchissent l'état local sans recharger la page.
- La propagation ne doit pas boucler (une fenêtre qui applique une modification reçue ne la re-propage pas).

### EF-3 — Pas de duplication des ordres vers le serveur en multi-fenêtre
- Si plusieurs fenêtres sont ouvertes, une modification ne doit générer **qu'un seul** bloc de changement envoyé au serveur.
- Règle : chaque bloc porte une **clé d'idempotence** (type d'opération + identifiant d'écriture + empreinte du contenu). La file `change_blocks` ignore un bloc dont la clé est déjà présente ; `POST /api/sync` ne pousse chaque bloc qu'une fois.
- Côté serveur, les opérations restent idempotentes (`update_ecriture` par id, `insert_ecriture` avec clé FEC quand applicable).

### EF-4 — Filtres de la liste des écritures
- Filtre par **journal** (liste des journaux existants).
- Filtre par **compte** (liste des comptes existants).
- Filtre par **montant** (plage min/max sur débit ou crédit).
- Les filtres sont **cumulatifs** (ET) et s'appliquent en temps réel, sans rechargement.

### EF-5 — Recherche progressive (autocomplétion)
- Dans tous les champs de saisie concernés (journal, compte, libellé, filtres), dès que l'utilisateur tape, l'UI propose la valeur **la plus vraisemblable** :
  - correspondance d'abord sur le **début** de la chaîne, puis sur une sous-chaîne ;
  - tri par pertinence puis par fréquence d'utilisation récente ;
  - navigation au clavier (↑/↓, `Entrée` pour valider, `Échap` pour fermer).
- Implémentation prévue : composant d'autocomplétion maison (champ + liste de suggestions), réutilisable pour les filtres et le formulaire.

## 4. Règles de gestion et cas limites

- **Édition concurrente** (deux fenêtres modifient la même écriture) : règle « dernier écrivain gagne » (last-write-wins) avec horodatage ; la modification la plus récente est propagée à toutes les fenêtres.
- La suppression d'une écriture existante reste possible et suit le même pipeline (bloc `delete_ecriture`, clé d'idempotence incluse).
- Hors ligne : l'édition fonctionne localement, la modification est en file jusqu'à la reconnexion (comportement existant).

## 5. Exigences non fonctionnelles

- Conserver le fonctionnement **offline-first** (aucune dépendance réseau pour éditer/filtrer).
- Accessibilité clavier complète pour l'édition inline et l'autocomplétion (ARIA combobox/grid selon le pattern retenu).
- Performance : filtres et autocomplétion en temps réel jusqu'à plusieurs milliers d'écritures (liste virtualisée si nécessaire).
- Aucune régression des tests existants (pytest backend, Vitest/Playwright UI).

## 6. Critères d'acceptation et tests prévus

- Tests unitaires : filtrage (journal/compte/montant, cumulatifs), matching de la recherche progressive, clé d'idempotence (pas de doublon en file).
- Tests E2E (Playwright) : deux pages ouvertes sur le même compte — modifier une écriture dans la page A, vérifier l'affichage dans la page B ; vérifier qu'un seul bloc est envoyé au serveur avec deux fenêtres ouvertes.
- Tests backend : `update_ecriture` idempotent (deux blocs identiques → un seul état final).

## 7. Hors périmètre (pour l'instant)

- Édition en masse / copier-coller de plusieurs écritures.
- Lettrage, pointage, pièces jointes.
- Gestion de conflits avancée (édition simultanée avec fusion) — LWW suffit à ce stade.
