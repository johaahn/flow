# Design — Authentification par certificats & clés AES par périmètre (BROUILLON, en cours de réflexion)

> Note de travail dictée le jour J — à valider avant toute implémentation. Ne pas committer tel quel.

## AC TLS (HTTPS) vs AC certificats utilisateurs (validé)

- **Deux AC distinctes** : l'AC du super admin (clé privée sur son poste client) ne sert
  **que** aux certificats utilisateurs (EKU clientAuth) — **pas** au certificat TLS du
  serveur, qui vient d'une AC séparée (publique type Let's Encrypt, ou AC infra dédiée).
  Sinon une fuite de la clé AC super admin permettrait d'émettre de faux certificats
  serveur → MITM.
- Aucun intérêt à partager la même AC : cela concentrerait le risque (fuite de la clé AC
  du cabinet = usurpation d'utilisateurs **et** de serveurs/MITM). HTTPS ne protège que
  le transport ; le zéro connaissance protège le reste.

## Qui est l'AC ? (validé)

- **Pas d'AC côté serveur.** L'AC, c'est le **super admin agissant depuis son propre
  poste** : il génère côté client (navigateur) la paire de clés de l'AC du cabinet,
  exporte la clé privée en PKCS#12 (transférée manuellement, jamais sur le serveur),
  et signe le certificat de l'administrateur du cabinet. L'admin du cabinet fait de même
  pour les certificats des utilisateurs.
- Variante simplifiée possible : certificats **auto-signés** par utilisateur (chacun est
  son propre AC) — l'enregistrement de la clé publique par l'admin fait office d'ancre de
  confiance. Le serveur ne fait que stocker/vérifier les parties publiques.

## Principes généraux

- **Plus aucun mot de passe** : toute l'authentification se fait par certificats (clé privée conservée dans le trousseau du poste).
- **Deux niveaux d'émission de certificats** :
  - le **super admin** (niveau instance/serveur) génère le **certificat d'administrateur de chaque cabinet** ;
  - l'**administrateur du cabinet** génère un certificat par utilisateur (expert-comptable, comptable, client…).
- **Écran d'authentification** : on sélectionne l'utilisateur auquel se connecter **parmi les certificats précédemment chargés sur le poste** (sélecteur de certificat local, clé privée dans le trousseau).

## Cycle de vie des certificats

- Sur la **page administrateur**, à la génération, le **certificat signé est proposé au
  téléchargement dans la vue admin** (bundle PKCS#12 : certificat + clé privée, protégé
  par une passphrase d'installation).
- Le bundle est **transféré manuellement** (hors bande) sur la machine de l'utilisateur, puis **chargé dans la vue de login** (sélecteur de certificats locaux).
- Une fois son certificat chargé et sélectionné, l'utilisateur peut **télécharger depuis le serveur les clés AES** (son blob chiffré, dé-enveloppé par sa clé privée) qui lui donnent accès aux **bases de données chiffrées sur le serveur**.

## Rôle du certificat côté serveur

- Le certificat permet de **stocker côté serveur la clé AES** : le serveur conserve la clé AES **chiffrée avec la clé publique de l'utilisateur**.
- Conséquence : **sans la clé privée, personne côté serveur ne peut déchiffrer** — y compris les personnes qui administrent/hébergent le serveur.
- **Blob par utilisateur**, stocké côté serveur, **chiffré avec la clé publique de cet utilisateur** : il contient **toutes les clés AES de déchiffrement** des clients sur lesquels l'utilisateur est autorisé à travailler.

## Granularité des clés AES (validé)

- **Unité de clé = couple (client, exercice)** : une clé AES par exercice N de chaque client — la clé ne vaut que pour l'exercice N de ce client.
- **Clé « base globale du cabinet »** : une clé AES **qui change à chaque exercice**, enveloppée pour **tous les utilisateurs du cabinet**.

## Création d'un nouvel exercice

- La création d'un nouvel exercice **génère une nouvelle clé AES** (clé d'exercice du client + clé d'exercice de la base globale du cabinet).
- **Seul l'expert-comptable peut créer un nouvel exercice** — l'administrateur **ne doit pas** le faire (correction explicite).
- L'expert-comptable a le droit d'**initier la création et le stockage** de ces clés AES.

## Dispatch des clés (wrap par utilisateur)

- Chacune des clés AES est **chiffrée pour chaque utilisateur autorisé à travailler sur le client** concerné.
- Le **blob chiffré** (par utilisateur, chiffré avec sa clé publique de certificat) est **stocké sur le serveur**.

## Révocation en cours d'exercice : blocage serveur, pas rotation de clé (validé)

- On **ne révoque pas la clé d'un utilisateur en cours d'exercice** (la clé déjà téléchargée reste valable localement).
- Le **serveur sait quel utilisateur travaille sur quel client** (table des droits dans `users.db` du cabinet) : si l'accès est **désactivé**, le serveur **bloque tout commit et tout téléchargement** de données sur ce client pour cet utilisateur — **toutes les routes de données** (db, sync, pull, history, restore, documents), via un **middleware d'autorisation centralisé**.
- Objectif : même si l'utilisateur possède encore la clé de déchiffrement, **bloquer les accès** pour éviter qu'il corrompe les bases. Conséquence assumée : un poste qui a déjà tiré les données les conserve localement (offline-first) ; la révocation empêche la poursuite de la synchro, pas la lecture du local.

## Renouvellement d'un certificat (validé)

1. **L'admin génère la nouvelle paire + le nouveau certificat côté client** (depuis son
   navigateur, page admin : serial neuf, validité notBefore/notAfter) ; export PKCS#12
   transféré manuellement au poste de l'utilisateur.
2. L'**admin enregistre la nouvelle clé publique** (`POST /api/pki/renew`) : l'ancien
   serial passe `revoked_at` (révoqué), le nouveau est actif. Le serveur refuse toute
   auth avec un certificat expiré ou révoqué.
3. **Re-wrap du blob utilisateur vers la nouvelle clé publique**, fait côté client par
   quelqu'un qui détient les clés en clair : l'utilisateur lui-même (login avec l'ancien
   certificat → unwrap du blob → re-wrap vers la nouvelle clé publique → `PUT
   /api/keys/blob` avec version attendue, comme `expected_hash`), ou l'expert-comptable
   (qui reconstruit le blob depuis ses propres clés). Le serveur ne peut pas le faire.
4. Conséquence : l'ancien certificat ne peut plus ni s'authentifier, ni dé-envelopper.

## Révocation du certificat lui-même (validé)

- Soit par **suppression de l'utilisateur**, soit par **renouvellement du certificat** (mise à jour de la paire de clés) : l'ancien certificat est révoqué et les éléments stockés sur le serveur sont **re-chiffrés vers la nouvelle clé publique** — l'ancien certificat n'y a donc plus accès.

## `users.db` par cabinet : ce qui est en clair, ce qui est chiffré

- **users.db n'a PAS de clé AES globale** : le serveur doit lire en clair les métadonnées de contrôle d'accès pour authentifier et bloquer :
  - liste des utilisateurs, **clés publiques des certificats** (SPKI + n° de série), **table des droits** user↔client (actif/désactivé) ;
  - ce bloc « clair » n'est **pas de la donnée comptable**.
- **Chiffré dans users.db** : uniquement le **bloc par utilisateur** = ses clés AES (par client/exercice + base globale) **enveloppées vers sa clé publique de certificat**. Jamais la clé privée, jamais les clés AES en clair.
- La **clé « base globale du cabinet » (par exercice, distribuée à tous les utilisateurs du cabinet)** ne chiffre PAS users.db : elle chiffre la **base de données métier globale du cabinet** (données partagées du cabinet), stockée à part.

## PKCS#12 (validé : aussi côté web)

- Le chargement des certificats doit fonctionner **aussi dans le client web** : un **parseur PKCS#12 en JS est nécessaire** (Web Crypto ne le lit pas nativement) ; natif côté Electron. Dépendance JS à ajouter.

## Bootstrap (validé)

- C'est l'**expert-comptable** qui gère la **première clé du premier exercice** de chaque client (création de la clé, wrap pour les utilisateurs autorisés, push du blob sur le serveur).

## Répartition des rôles

- **Administrateur (du cabinet)** : **création des utilisateurs** (et émission de leurs certificats).
- **Expert-comptable** : gère les **clients** (création des clients, création des exercices, clés AES associées) **et les droits d'accès aux clients** (attachement client ↔ utilisateur).

## Administration (rattachements et mises à jour des blobs)

- Dans la **vue de l'expert-comptable** (gestion des clients), on peut **attacher un client à un utilisateur**.
- Lors de cette mise à jour, il faut **mettre à jour le blob chiffré** de l'utilisateur pour y inclure la **clé AES de ce client pour l'année/exercice en cours**.
- Si le client **existe déjà**, on **réutilise sa clé AES existante** (pas de régénération) — juste l'ajouter au blob de l'utilisateur.
- À l'**ouverture d'un nouvel exercice** pour un client, il faut **mettre à jour l'ensemble** des blobs concernés (nouvelle clé d'exercice pour ce client + clé d'exercice pour la base globale du cabinet).

## Escrow : décision produit (validé)

- **Le super admin n'a AUCUN accès à la comptabilité** — uniquement les utilisateurs du cabinet y ont accès.
- Donc **pas de copie de secours vers le super admin**. Conséquence : perte de la clé privée d'un utilisateur = données irrécupérables, sauf si un **autre membre du cabinet** (ex. l'expert-comptable) conserve une copie enveloppée de secours — ce qui reste compatible avec « uniquement les utilisateurs du cabinet ».
- Le super admin gère uniquement le niveau instance : création des cabinets, émission des certificats d'administrateur de cabinet.

## Multi-serveur (validé)

- L'architecture est **compatible multi-serveurs** : les blobs sont chiffrés de bout en bout (clés enveloppées vers les clés publiques des utilisateurs), donc **n'importe quel serveur peut stocker/relayer les mêmes blobs** — la confidentialité ne dépend pas du serveur.
- Conditions :
  - **AC du cabinet** (et non de l'instance) : les certificats doivent être valides sur tous les serveurs du cabinet ;
  - la **table des droits (users.db)** doit être répliquée entre serveurs (sinon la révocation n'est pas garantie partout) : canal à part, en clair côté serveur (ce sont des métadonnées de contrôle d'accès, pas des données comptables) — réplication serveur↔serveur ou push signé de « commits de droits » par l'expert-comptable vers chaque serveur. Les **blobs de données**, eux, répliquent par le commit/push/merge existant (le client sert de relais entre serveurs, cf. `sync-servers.js`) ;
  - la clé de commit serveur (V-ARC-4) reste **par serveur** et orthogonale.

## Questions restantes (à trancher à l'implémentation)

- **Format exact du blob par utilisateur** (JSON signé/versionné ?) et sa rotation.
- **Stockage de la clé privée côté web** (IndexedDB non extractible) vs Electron (trousseau OS) — le login se fait par sélection de certificat dans l'UI (pas de mTLS au niveau TLS).
