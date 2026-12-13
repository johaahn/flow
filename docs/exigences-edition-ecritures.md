# Document d'exigences — Édition des écritures (Flow)

- **Statut** : amorcé (v0.1) — document vivant, à mettre à jour à chaque évolution du projet
- **Date de création** : 2026-12-13
- **Périmètre** : onglet « Écritures » de l'interface web (édition, multi-fenêtres, filtres, recherche progressive)

## Historique des versions

| Version | Date | Auteur | Changements |
|---|---|---|---|
| 0.1 | 2026-12-13 | Flow | Amorce : périmètre, EF-1 à EF-5, règles de gestion, critères d'acceptation |
| 0.2 | 2026-12-13 | Flow | Détail de EF-5 : règles de matching, tri, clavier, composant, critères d'acceptation |
| 0.3 | 2026-12-13 | Flow | Ajout EF-6 (CRUD comptes), EF-7 (onglet exercices avec bornes de dates), EF-8 (état brouillon/validé/erreur), EF-9 (grille éditable + navigation clavier) |
| 0.4 | 2026-12-13 | Flow | Ajout EF-10 : versionnage du schéma des bases client, négociation synchrone client/serveur, refus des incréments d'ancienne version, règles de migration des nouveaux champs |
| 0.5 | 2026-12-13 | Flow | Ajout EF-11 : rôles utilisateurs (administrateur, expert-comptable, comptable) et droits d'accès associés |
| 0.6 | 2026-12-13 | Flow | Ajout EF-12 : exigences de chaque visualisation (écritures, comptes, exercices, clients, utilisateurs, blocs, historique) et du menu de navigation entre les vues |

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

**Principe** : dès que l'utilisateur tape dans un champ concerné, l'UI propose la valeur
**la plus vraisemblable**, sans attendre la validation.

**5.1 Champs concernés**
- Formulaire de saisie : sélecteurs **journal** et **compte** (remplacés par des champs avec
  autocomplétion), champ **libellé** (suggestions issues de l'historique des libellés déjà saisis).
- Barre de filtres (EF-4) : filtres **journal** et **compte** avec autocomplétion + option « Tous ».
- L'édition inline (EF-1) réutilise le même composant pour journal/compte.

**5.2 Règles de matching**
- Normalisation avant comparaison : insensible à la casse et **aux accents** (é→e), espaces normalisés.
- Une valeur correspond si la requête est un **préfixe** de la valeur (ex. « ve » → « VTE — Ventes »)
  ou une **sous-chaîne** (ex. « ente » → « Ventes »). Les valeurs sans correspondance sont exclues.
- Recherche sur le texte affiché complet (code + libellé), ex. « 707 » ou « banque » trouvent
  « 512 — Banque ».

**5.3 Tri des propositions (du plus au moins vraisemblable)**
1. Correspondance par préfixe, triée alphabétiquement ;
2. Correspondance par sous-chaîne, triée alphabétiquement ;
3. À égalité de pertinence : **fréquence d'utilisation récente** (dernier usage d'abord), puis ordre alphabétique.
- La partie de la suggestion qui correspond à la requête est **mise en évidence** (gras).

**5.4 Interaction**
- Déclenchement dès le **1er caractère** ; liste vide masquée si aucune correspondance.
- Clavier : `↑`/`↓` naviguent dans la liste, `Entrée` valide la suggestion surlignée,
  `Échap` ferme la liste sans changer la valeur, `Tab` valide la suggestion surlignée si elle existe.
- Souris : clic sur une suggestion la valide ; clic ailleurs ferme la liste.
- Si aucune suggestion : le champ accepte la **saisie libre** (utile pour le libellé) ;
  pour les filtres journal/compte, afficher « Aucun résultat » et conserver le filtre « Tous ».
- La liste déroulante ne dépasse pas ~8 lignes visibles (ascenseur au-delà).

**5.5 Composant et accessibilité**
- Composant maison réutilisable `AutocompleteInput` (champ texte + liste déroulante) :
  pattern ARIA **combobox** (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant` ;
  liste `role="listbox"`, suggestions `role="option"` avec `aria-selected`).
- Filtrage côté client en O(n) sur les données locales (journaux, comptes, libellés récents) ;
  aucune requête réseau. Debounce facultatif (~100 ms) si la liste dépasse 10 000 entrées.

**5.6 Critères d'acceptation EF-5**
- Taper « ve » dans le champ journal propose « VTE — Ventes » en première position.
- Taper « 512 » ou « banque » propose « 512 — Banque ».
- Les accents sont ignorés : « cheq » trouve « Chèque émis ».
- Navigation clavier complète (↑/↓/Entrée/Échap) testable en E2E.
- Un libellé saisi librement reste accepté quand aucune suggestion ne correspond.

### EF-6 — Visualisation et gestion des comptes
- Onglet dédié listant tous les **comptes** (numéro, libellé) sous forme de tableau éditable (EF-9).
- **Création** d'un compte (numéro unique, libellé) ; **suppression** d'un compte autorisé
  uniquement s'il n'est référencé par aucune écriture (sinon erreur explicite).
- Édition inline du libellé (le numéro reste la clé d'identification ; édition du numéro possible si non référencé).

### EF-7 — Onglet exercices
- Onglet dédié listant les **exercices**, chacun défini par une **date de début** et une **date de fin** (validation : début ≤ fin).
- Création / édition / suppression d'un exercice (tableau éditable EF-9).
- Chaque écriture est **associée à un exercice** (`exercice_id`) ; à la saisie, l'exercice dont les bornes
  contiennent la date de l'écriture est proposé automatiquement.
- **Règle bloquante** : une écriture ne peut pas avoir une date hors des bornes de son exercice
  (validation côté client et côté serveur à la sync ; l'écriture en erreur est rejetée avec un message explicite).

### EF-8 — État de l'écriture (brouillon / validé / erreur)
- Toute écriture porte un champ **état** : `brouillon` (défaut), `validé` ou `erreur`.
- L'état est éditable inline (liste déroulante) et peut aussi être posé automatiquement :
  `erreur` si la validation des bornes d'exercice échoue, `validé` sur choix explicite de l'utilisateur.
- L'état est stocké côté serveur, synchronisé comme les autres champs, et filtrable dans la liste (EF-4).

### EF-9 — Tableau éditable avec navigation rapide
- Les tableaux (écritures, comptes, exercices) sont des **grilles éditables** : clic sur une cellule → édition.
- Navigation rapide au clavier pour la saisie manuelle à la chaîne :
  - `Entrée` valide la cellule et passe à la cellule suivante (vers le bas, ou colonne suivante en fin de ligne selon préférence) ;
  - `Tab` / `Maj+Tab` déplacent d'une cellule à l'autre (cellule suivante / précédente) ;
  - `Échap` annule l'édition en cours ;
  - flèches `↑`/`↓`/`←`/`→` déplacent la sélection quand la cellule n'est pas en édition.
- Validation par cellule : `Entrée` ou perte de focus valident ; invalide → cellule marquée en erreur, valeur conservée, message affiché.

### EF-10 — Versionnage du schéma des bases client
- Chaque base client — fichier SQLite sur le serveur **et** copie IndexedDB du navigateur —
  porte un **numéro de version de schéma** (`SCHEMA_VERSION`), stocké via `PRAGMA user_version`
  côté serveur et dans les métadonnées locales côté client.
- Le serveur publie sa version courante et la **liste des migrations** via `GET /api/schema`
  (version, nom, champs ajoutés, règle de construction de chaque nouveau champ).
- **Négociation synchrone à la connexion** : le client envoie sa `schema_version` dans chaque
  `POST /api/sync`. Tant que les versions client et serveur diffèrent, le serveur **refuse les
  blocs de changement** (HTTP 409, `upgrade_required: true`, `server_version`, `client_version`) :
  un client hors ligne ancien qui a accumulé des ordres de l'ancienne version ne peut pas les
  pousser — c'est au client, une fois connecté, de décider de passer à la mise à jour.
- **Mise à jour déclenchée par le client connecté** : le client récupère `/api/schema`, applique
  les migrations sur sa copie locale (IndexedDB), bump sa version, puis resynchronise.
- **Règle de construction d'un nouveau champ** : définie dans la migration et appliquée
  identiquement des deux côtés. Exemples : `ecritures.etat` → `'brouillon'` par défaut ;
  `ecritures.exercice_id` → `NULL` ; nouvelle table `exercices` → vide.
- **Antériorité supportée par le serveur** : les bases de version ≥ `MIN_SUPPORTED_VERSION`
  sont acceptées ; à l'ouverture, le serveur applique les migrations manquantes et estampille
  la base avec la version courante.

### EF-11 — Rôles utilisateurs et droits d'accès
- Chaque utilisateur a un **rôle** : `administrateur`, `expert-comptable` ou `comptable`.
  Le **premier utilisateur inscrit devient administrateur** ; les suivants sont `comptable` par défaut.
- **Administrateur** : accès à tout, dont une interface de **gestion des utilisateurs**
  (création, modification du rôle/mot de passe, suppression — avec garde-fous :
  pas de suppression de soi-même ni du dernier administrateur).
- **Expert-comptable** : **pas d'accès à la liste des utilisateurs**, mais accès à la
  **gestion de la liste des clients** (informations légales : société, SIREN — éditables ;
  informations sur la base de données : taille, nombre d'écritures, version de schéma,
  dernier snapshot) et à la comptabilité.
- **Comptable** : accès **uniquement à la comptabilité** (ses écritures, comptes, exercices,
  blocs, historique) — aucun accès aux endpoints utilisateurs/clients.
- Le rôle est stocké avec l'utilisateur, exposé par `GET /api/me`, vérifié côté serveur
  sur chaque endpoint sensible (`403` si rôle insuffisant) et utilisé côté interface
  pour n'afficher que les onglets autorisés.
- API : `GET/POST /api/users`, `POST /api/users/<username>/update`,
  `POST /api/users/<username>/delete` (administrateur) ; `GET /api/clients`
  (administrateur + expert-comptable).

### EF-12 — Vues de l'application et menu de navigation
L'application est structurée en **vues** (onglets), accessibles via un **menu de navigation**
(barre d'onglets en haut de page, `role="tablist"`). Une seule vue est visible à la fois ;
le menu indique la vue active (`aria-selected`, classe `active`).

**12.1 Vues et contenu exigé**
| Vue | Contenu | Rôle autorisé |
|---|---|---|
| **Écritures** | barre de filtres (EF-4), formulaire de saisie (EF-5), grille éditable des écritures (EF-1/EF-9) avec état (EF-8) et exercice (EF-7) | tous |
| **Comptes** | grille éditable des comptes + création/suppression (EF-6) | tous |
| **Exercices** | grille éditable des exercices (date début/fin) + création/suppression (EF-7) | tous |
| **Blocs de changement** | liste des blocs en attente de sync + bouton « Synchroniser maintenant » + compteur dans le menu | tous |
| **Historique** | liste des snapshots avec restauration | tous |
| **Clients** | liste des clients : infos légales éditables (société, SIREN) + infos base (taille, nb écritures, version schéma, dernier snapshot) | administrateur, expert-comptable |
| **Utilisateurs** | création/modification/suppression des utilisateurs (rôle, mot de passe) | administrateur |

**12.2 Règles du menu**
- Les onglets « Clients » et « Utilisateurs » sont **masqués selon le rôle** (EF-11) ; la visibilité
  est appliquée au chargement (rôle lu via `GET /api/me`) et à chaque changement de rôle.
- Le compteur de blocs en attente est affiché dans l'onglet « Blocs de changement ».
- La navigation clavier entre onglets suit le pattern ARIA tabs (flèches gauche/droite optionnelles,
  onglet actif annoncé via `aria-selected`).
- L'en-tête commun (logo, statut connexion, utilisateur + rôle affiché, déconnexion) est présent sur toutes les vues.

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

- Tests unitaires : filtrage (journal/compte/montant, cumulatifs), **matching/tri EF-5** (préfixe > sous-chaîne > fréquence, normalisation accents/casse), clé d'idempotence (pas de doublon en file).
- Tests E2E (Playwright) : deux pages ouvertes sur le même compte — modifier une écriture dans la page A, vérifier l'affichage dans la page B ; vérifier qu'un seul bloc est envoyé au serveur avec deux fenêtres ouvertes.
- Tests backend : `update_ecriture` idempotent (deux blocs identiques → un seul état final).

## 7. Hors périmètre (pour l'instant)

- Édition en masse / copier-coller de plusieurs écritures.
- Lettrage, pointage, pièces jointes.
- Gestion de conflits avancée (édition simultanée avec fusion) — LWW suffit à ce stade.
