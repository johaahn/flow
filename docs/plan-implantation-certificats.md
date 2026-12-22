# Plan d'implantation — Auth par certificats & clés AES par (client, exercice)

Design validé : `docs/design-certificats-cles-aes.md`.
Règle d'architecture absolue (docs/exigences-edition-ecritures.md §1) : toute la
comptabilité reste côté client ; le serveur ne stocke que des blobs chiffrés +
métadonnées de contrôle d'accès (jamais de clé privée, jamais de donnée comptable
en clair).

## Principes verrouillés

- **PKI 100 % côté client** : paires de clés + certificats générés dans le navigateur de
  l'admin (ou du super admin) ; à la génération, le **certificat signé est proposé au
  téléchargement dans la vue admin** (PKCS#12, clé privée + passphrase), transféré
  manuellement vers le poste de l'utilisateur. Le serveur ne stocke que les parties
  publiques et ne génère jamais de clé.
- **Plus de mot de passe** : login = sélection d'un certificat chargé localement +
  challenge-response signé par la clé privée (vérifié avec la clé publique enregistrée).
- **Deux AC distinctes** : AC super admin (poste client, EKU clientAuth, certificats
  utilisateurs uniquement) et AC séparée pour le TLS du serveur (EKU serverAuth,
  ex. Let's Encrypt). + épinglage (pinning) du certificat serveur côté client.
- **Clés AES** : unité = **(client, exercice)** ; + une **clé « base globale du cabinet »**
  par exercice, enveloppée vers tous les utilisateurs du cabinet.
- **`users.db` par cabinet** : en clair côté serveur, uniquement les métadonnées de
  contrôle d'accès (utilisateurs, certificats publics, droits user↔client) ; chiffré :
  le **blob par utilisateur** (ses clés AES enveloppées vers sa clé publique).
- **Rôles** : admin = création des utilisateurs + génération des certificats (y compris
  renouvellement) ; expert-comptable = clients, exercices, clés AES, droits d'accès
  client↔utilisateur, bootstrap de la première clé du premier exercice.
- **Révocation** : pas de rotation de clé en cours d'exercice — le serveur **bloque
  toutes les routes de données** (middleware centralisé) si le droit est désactivé ou le
  certificat révoqué. Renouvellement = admin génère un nouveau certificat (nouveau serial)
  dans la vue admin → ancien révoqué → blob re-wrappé vers la nouvelle clé publique côté
  client (par l'utilisateur avec son ancienne clé, ou par l'expert-comptable).
- **Super admin** : aucun accès à la comptabilité, **pas d'escrow** vers lui.
- **Multi-serveurs** : données = commit/push/merge existant (client relais entre
  serveurs) ; droits = réplication dédiée serveur↔serveur (métadonnées de contrôle
  d'accès). Un serveur corrompu/MITM ne peut ni lire (chiffrement de bout en bout) ni
  modifier sans détection (AES-GCM + hash chaînés) ; risques résiduels = dispo/rollback,
  couverts par pinning + multi-serveurs.

## Phase 0 — Socle serveur : tables + enregistrement des certificats (`app/pki.py`)

- Tables `users.db` par cabinet : `certs(username, serial, spki_b64, cert_der_b64,
  not_after, created_at, revoked_at)`, `rights(username, client_id, actif, updated_at)`,
  `user_blob(username, wrap_b64, version, updated_at)`.
- Endpoints : `POST /api/pki/register`, `POST /api/pki/renew` (admin), `GET /api/pki/crl`,
  `POST /api/pki/revoke`, `GET/PUT /api/keys/blob` (version attendue anti-conflit),
  `GET/PUT /api/rights` (expert-comptable).
- Super admin (instance) : création de cabinet + génération côté client du certificat
  admin du cabinet.

## Phase 1 — Modèle de clés & stockage chiffré

- Blob de données chiffré par (client, exercice) — extension du vault actuel.
- Création d'exercice (**expert-comptable seul**) : nouvelle clé (client, exercice N+1)
  + rotation de la clé globale du cabinet → re-wrap vers tous les utilisateurs autorisés →
  push des blobs (clé existante réutilisée si le client existe déjà).

## Phase 2 — Authentification par certificat

- Page admin / super admin (JS) : génération paire + certificat signé, téléchargement
  PKCS#12 dans la vue admin.
- Login : sélecteur de certificat parmi ceux chargés localement ; chargement PKCS#12
  (natif Electron, parseur JS côté web — dépendance à ajouter) ; challenge-response signé.
- Session = (cabinet, serial de certificat) ; refus si expiré ou révoqué.

## Phase 3 — Middleware d'autorisation serveur

- Toutes les routes de données (`/api/db`, `/api/sync*`, `/api/history`,
  `/api/restore`, documents, backup) vérifient `rights.actif` + `certs.revoked_at IS NULL`
  → 403 sinon.

## Phase 4 — Client (web + Electron)

- `app/static/js/pki-client.js` : parse PKCS#12, stockage clé privée (Electron : trousseau
  OS via `safeStorage` ; web : IndexedDB, CryptoKey non extractible), sélecteur de
  certificat, signature du challenge, unwrap du blob → clés AES **en RAM uniquement**
  (ECIES : ECDH + HKDF + AES-GCM). Pinning du certificat serveur.
- Déchiffrement des blobs par (client, exercice) ; `session-key.js` : clé de session =
  clé de l'exercice courant.

## Phase 5 — Multi-serveurs

- Données : commit/push/merge existant, client relais (`sync-servers.js`) — inchangé.
- Droits : réplication serveur↔serveur dédiée.

## Phase 6 — Sauvegarde / restauration (remplace PR #49)

- Export admin = métadonnées publiques (certs publics, droits) + blobs enveloppés ;
  import sur instance vierge = recopie à l'aveugle + réémission des certificats.

## Phase 7 — Migration & tests

- **Migration progressive** : le login par mot de passe reste actif (transitoire) ;
  chaque utilisateur migre vers un certificat via la vue admin (enrollment). Les données
  existantes sont re-chiffrées vers les nouvelles clés (client, exercice) côté client.
- Quand tous les utilisateurs d'un cabinet ont un certificat, le mode « droits »
  s'active (le middleware bloque par défaut) et le login par mot de passe peut être retiré.
- pytest (PKI, droits, middleware 403, wrap/unwrap, renouvellement, backup) +
  vitest (parse PKCS#12, challenge-response, unwrap, pinning). Statut : **129 tests
  passent** ; login mot de passe encore supporté en transitoire.

## Ordre conseillé

0 → 1 → 2 → 3 → 4 → 5 → 6 → 7. Chemin critique : 0–3 (auth + autorisation).

## Plan de modification par fichier

### Nouveaux fichiers
- `app/pki.py` — tables `certs`/`rights`/`user_blob`, enregistrement parties publiques,
  révocation/renouvellement, vérification de signatures, endpoints PKI (phases 0, 2, 3).
- `app/static/js/pki-client.js` — génération client des paires/certs, parse PKCS#12 (web),
  stockage clé privée (Electron trousseau / web IndexedDB non extractible), sélecteur de
  certificat, challenge-response, unwrap du blob (ECIES), pinning serveur (phases 2, 4).
- `tests/test_pki.py` — tests pytest PKI, droits, middleware 403, wrap/unwrap (phase 7).

### Fichiers modifiés
- `app/auth.py` — login par certificat au lieu du mot de passe, migration schéma `users.db` (phase 2).
- `app/routes.py` — endpoints PKI/droits/blob + middleware d'autorisation centralisé sur
  toutes les routes de données (phase 3).
- `app/vault.py` — vault par **(client, exercice)** (phase 1).
- `app/backup.py` — export/import de blobs enveloppés + métadonnées publiques (phase 6).
- `app/templates/login.html` — sélecteur de certificat + upload PKCS#12 (phase 2).
- `app/templates/index.html` — vue admin : génération/téléchargement des certificats ;
  vue expert-comptable : clients, exercices, attachement client↔utilisateur (phases 0–3).
- `app/static/js/auth.js` — flux de login par certificat (phase 2).
- `app/static/js/crypto-client.js` — helpers ECIES wrap/unwrap, génération de clés (phase 4).
- `app/static/js/session-key.js` — clé de session = clé de l'exercice courant via unwrap (phase 4).
- `app/static/js/main.js` — câblage des nouvelles vues, déverrouillage via blob (phase 4).
- `app/static/js/sync.js` — pull/push par (client, exercice) (phase 1).
- `electron/main.js` (+ preload) — trousseau OS, parse PKCS#12 natif, pinning (phases 2, 4).
- `tests/` — `test_pki.py` + tests droits/middleware + vitest `pki-client` (phase 7).
