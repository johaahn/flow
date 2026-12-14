# Architecture des données — Flow

## Vue d'ensemble

Trois niveaux de stockage : le **serveur distant** (auth + synchro + stockage chiffré), le **poste local Electron** (travail 100 % local), et le **navigateur** (cache offline).

---

## 1. Serveur distant (`DATA_DIR/`)

### En clair (indispensable au fonctionnement)

| Fichier | Rôle |
|---------|------|
| `users.db` | Base d'authentification. **Non chiffrée** : le serveur doit pouvoir authentifier. |

### Chiffré (répertoire par cabinet)

```
data/
├── users.db                  ← en clair (auth)
└── <cabinet>/                ← tout chiffré AES-GCM
    ├── client_<id_client>.db            ← fiche client
    └── exercice_<id_client>_<année>.db   ← exercice
```

- **`client_<id_client>.db`** : informations générales du client du cabinet (préfixe `client_`).
- **`exercice_<id_client>_<année_exercice>.db`** : données liées à l'exercice (ex: `exercice_42_2026.db`) : `ecritures`, `liasses`, `relevés`, `factures`, `documents`, `sync_log` (préfixe `exercice_`).
- Le contenu est chiffré (AES-GCM, V-ARC-4). Côté serveur, les commits `sync_log` ont leur `hash` en clair (vérification sans clé) et `data_chiffre` chiffré.
- **Liste des clients** d'un cabinet : listing des fichiers `client_*.db` dans `data/<cabinet>/`.

---

## 2. Poste local (Electron) — miroir du serveur, en clair

```
userData/data/
├── config.json                          ← { "token_api": "...", "serveur": "https://..." } (seul fichier de config)
└── <cabinet>/                           ← tout en clair
    ├── client_<id_client>.db            ← fiche client : société, SIREN, régime, liasse, banque, exercice en cours
    └── exercice_<id_client>_<année>.db   ← exercice : écritures, liasses, relevés, factures, documents, sync_log
```

| Élément | Détail |
|---------|--------|
| `config.json` | Remplace `users.db` côté local : contient uniquement `token_api` + URL du serveur. Aucune liste d'utilisateurs en local. |
| Liste des clients | Obtenue par **listing des fichiers** `client_*.db` dans `<cabinet>/`, puis lecture du nom/société dans chaque base. |
| Préfixes | `client_<id>.db` = fiche client (infos générales) ; `exercice_<id>_<année>.db` = données d'exercice (écritures, liasses, relevés, factures, sync_log). |
| `sync_log` | Hash chaîné **en clair** (pas de `data_chiffre` côté local). |
| IndexedDB `flow-local` | Cache UI uniquement (`comptes`, `journaux`, `ecritures`, `exercices`, `change_blocks`) ; la source de vérité est le SQLite local. |

Le sous-processus Python est lancé par `electron/main.js` avec `FLOW_DATA_DIR=userData/data`.

---

## 3. Architecture des tables

### `users.db` (serveur, en clair)

```sql
CREATE TABLE users (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    mail        TEXT NOT NULL UNIQUE,        -- identifiant de connexion
    user        TEXT NOT NULL,               -- nom affiché
    password_hash TEXT NOT NULL,             -- Argon2 (EF cible) ou PBKDF2 (actuel)
    salt        TEXT NOT NULL,
    token_api   TEXT NOT NULL UNIQUE,        -- flow_api_key pour l'accès aux bases chiffrées
    cabinet     TEXT NOT NULL,               -- répertoire data/<cabinet>/
    type        TEXT NOT NULL DEFAULT 'comptable',  -- admin | expert-comptable | comptable
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### `client_<id_client>.db` (serveur, chiffré — fiche client)

```sql
CREATE TABLE client (
    id          INTEGER PRIMARY KEY,
    societe     TEXT NOT NULL,               -- raison sociale
    siren       TEXT NOT NULL,
    regime_fiscal TEXT NOT NULL,             -- ex: SCI_IR, SCI_IS, SAS_IS
    liasse      TEXT NOT NULL,               -- liasse associée (2065, 2072-S, ...)
    banque      TEXT,                        -- banque / IBAN
    exercice_en_cours TEXT,                  -- année de l'exercice ouvert
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### `exercice_<id_client>_<année>.db` (serveur, chiffré — exercice)

```sql
CREATE TABLE ecritures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT NOT NULL,
    journal_id INTEGER NOT NULL REFERENCES journaux(id),
    compte_id INTEGER NOT NULL REFERENCES comptes(id),
    libelle TEXT NOT NULL,
    debit REAL NOT NULL DEFAULT 0,
    credit REAL NOT NULL DEFAULT 0,
    etat TEXT NOT NULL DEFAULT 'brouillon',  -- brouillon | valide | erreur | lettré
    ecriture_num TEXT,
    hash TEXT,                               -- hash chaîné du commit
    piece_ref TEXT,
    piece_hash TEXT,
    lettrage_code TEXT,
    lettrage_date TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE comptes (id INTEGER PRIMARY KEY AUTOINCREMENT, numero TEXT NOT NULL UNIQUE, libelle TEXT NOT NULL);
CREATE TABLE journaux (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, libelle TEXT NOT NULL);
CREATE TABLE liasses (id INTEGER PRIMARY KEY AUTOINCREMENT, cerfa TEXT NOT NULL, xml TEXT NOT NULL, updated_at TEXT);
CREATE TABLE releves (id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT, libelle TEXT, montant REAL, compte_id INTEGER, source TEXT);
CREATE TABLE factures (id INTEGER PRIMARY KEY AUTOINCREMENT, numero TEXT, date TEXT, tiers TEXT, montant_ht REAL, tva REAL, montant_ttc REAL, statut TEXT, fichier TEXT);
CREATE TABLE documents (id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT NOT NULL UNIQUE, fournisseur TEXT, contenu BLOB);
CREATE TABLE sync_log (                             -- commits
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT NOT NULL,
    op TEXT NOT NULL,
    ecriture_id INTEGER,
    hash TEXT NOT NULL,                             -- en clair même côté serveur
    data_chiffre TEXT                               -- AES-GCM (serveur) / data en clair (local)
);
```

## 4. Règles de chiffrement

- **Serveur** : seul `users.db` est en clair (auth). Tous les `*.db` sous `data/<cabinet>/` sont chiffrés AES-GCM.
- **Accès** : le client s'authentifie par `token_api` (lu dans `users.db`) ; le serveur ne connaît jamais la clé AES des données.
- **Hash en clair** : les hash chaînés des commits restent lisibles côté serveur pour la synchro et la vérification d'intégrité sans déchiffrement.
- **Merge multi-utilisateur** : chaque table chiffrée contient sa chaîne de commits (`sync_log`) permettant le merge de modifications concurrentes (plusieurs utilisateurs d'un même cabinet). Règles EF-18 : LWW par `ts`, double suppression = no-op, double ajout = deux lignes. Le merge se fait sur les commits (hash vérifiables sans déchiffrer côté serveur, données déchiffrées côté client).
