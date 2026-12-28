# flow

Intelligent accounting software for French companies — **zero-knowledge**: a Flask
server that only stores AES-256-GCM encrypted blobs, and an offline-first browser
client where all accounting happens locally.

## Pourquoi Flow (face aux solutions du commerce)

Sans les nommer, les logiciels de comptabilité SaaS du marché partagent un même
modèle : vos écritures vivent en clair sur les serveurs de l'éditeur, accessibles
à ses équipes, à ses sous-traitants et à toute réquisition légale adressée à
l'éditeur. Flow inverse ce modèle :

- **Vos données vous appartiennent, techniquement.** Chiffrement AES-256-GCM dont
  la clé est dérivée de votre mot de passe côté client : le serveur stocke des
  blobs qu'il ne peut pas déchiffrer. Même l'éditeur de l'instance ne peut pas
  lire votre comptabilité.
- **Fonctionnement hors-ligne.** Toute la comptabilité se fait dans le
  navigateur, même sans connexion. La synchro n'est qu'un confort, pas une
  dépendance.
- **Code ouvert et auditable.** Pas de boîte noire : chaque traitement est
  lisible, testable, vérifiable — un atout pour la piste d'audit et la
  responsabilité de l'expert-comptable.
- **Pas de verrouillage propriétaire.** Les échanges se font sur des formats
  ouverts et normalisés (FEC article A.47 A-1 du LPF, XML XSD officiels) :
  vous pouvez repartir avec vos données à tout moment.
- **L'IA travaille pour vous, pas contre votre confidentialité.** Les proxys
  OCR/LLM sont « zéro rétention » (rien n'est stocké côté serveur), et un mode
  LLM local (poids Hugging Face en cache) permet même de ne rien envoyer du
  tout à l'extérieur.
- **Un équilibre de prix retrouvé entre saisie et jugement.** La saisie a de la
  valeur — c'est longtemps ce qui fondait la prestation comptable. Mais une
  fois automatisée, elle tend à devenir quasi gratuite : la valeur se déplace
  naturellement vers ce que la machine ne sait pas faire — le jugement, le
  contrôle et le conseil. Flow accompagne ce mouvement : la machine prend la
  saisie, l'expert-comptable concentre sa prestation sur l'expertise.
- **Un pilotage de la comptabilité par l'IA, strictement local et borné.**
  L'application embarque un **serveur MCP** (HTTP JSON-RPC sur `127.0.0.1`
  uniquement) qui expose des outils à un LLM externe : recherche d'écritures,
  lecture de documents, proposition de comptes, correction de propositions.
  Les mêmes contrôles d'accès que l'IHM s'appliquent selon le rôle, et le MCP
  **ne peut pas valider une écriture** : la validation reste un acte humain.
  L'automatisation est donc traçable, réversible et jamais autonome.
- **Résilience : le travail comptable continue même sans serveur.** En cas de
  problème réseau ou d'attaque cyber contre les serveurs de Flow, vous continuez
  à travailler localement sur votre comptabilité : aucune donnée n'est perdue,
  la synchro reprendra ensuite. Seuls les services qui dépendent de tiers restent
  indisponibles dans ce cas : télédéclaration (EDI Teledec), facturation
  électronique, relevés bancaires en ligne, analyse d'image (OCR/LLM) et mise à
  disposition de services au client.
- **Multiposte et multi-serveur natifs.** Flow se déploie où vous voulez : poste
  unique, plusieurs postes synchronisés via le coffre-fort chiffré, ou instance
  locale dans un gros cabinet. Chaque serveur reste un coffre-fort aveugle :
  la synchronisation entre sites ne fait transiter que des blobs chiffrés, et
  aucun site ne peut lire les données d'un autre. **Vous avez une infrastructure
  ? Vous pouvez héberger un serveur local. Sinon, pas de souci : Flow vous en
  propose un, dédié pour vous ou partagé.**
- **Une prestation client hors d'atteinte aujourd'hui.** Parce que vous pouvez
  déployer Flow en propre, vous pouvez offrir à votre client ce qu'aucun SaaS
  hébergé ne permet : un **accès direct, temps réel et confidentiel à sa propre
  comptabilité**, sans que ses données transitent ni ne résident chez un éditeur
  tiers. Un service différenciant que l'expert-comptable peut vendre à son
  client, et qu'aucune solution du commerce ne peut répliquer sans renoncer
  à son modèle.

## L'expert-comptable à l'ère de l'IA

L'IA ne remplace pas l'expert-comptable : elle déplace son métier de la
**saisie** vers le **jugement**. Flow est conçu dans cette optique — l'OCR et le
LLM ne créent jamais d'écriture directement : ils proposent des lignes que
l'opérateur **valide une à une**, et chaque validation alimente un apprentissage
qui améliore les propositions suivantes. L'expert reste le seul décideur de ce
qui entre en comptabilité, conserve la maîtrise du lettrage, des contrôles et
de la liasse fiscale transmise. L'automatisation prend en charge la capture et
la proposition ; la responsabilité, le conseil et la certification restent
humains.

Cette architecture ouvre aussi une **prestation client inédite** : un accès
direct, en temps réel et strictement confidentiel du client à sa propre
comptabilité, hébergée chez vous et non chez un éditeur. C'est un service que
vous pouvez vendre à vos clients et qu'aucune solution du commerce ne peut
offrir sans exposer leurs données à un tiers.

## Maturité par fonction

État au dernier commit — **aucune fonction n'est encore déclarée stable** ;
la validation se fait par l'exploitation réelle en cabinet. Ne prenez pas
ces statuts pour une promesse de production : tout est aujourd'hui au stade
indiqué ci-dessous.

| Fonction | Maturité |
|---|---|
| Saisie et édition des écritures (brouillon → validé) | 🟡 draft — validation par l'exploitation |
| Grand livre, lettrage, recherche | 🟡 draft — validation par l'exploitation |
| Import FEC (texte plat & XML XSD) | 🟡 draft — validation par l'exploitation |
| Banque : OCR de relevés → écritures proposées à valider | 🟡 draft — validation par l'exploitation |
| Documents : pipeline OCR → LLM → brouillons | 🟡 draft — validation par l'exploitation |
| Compte de résultat, bilan, plaquette | 🟡 draft — validation par l'exploitation |
| TVA (CA3) | 🟡 draft — validation par l'exploitation |
| Impôt sur les sociétés (liasses 2050-2059) | 🟡 draft — validation par l'exploitation |
| Transmission EDI Teledec | 🟡 draft — validation par l'exploitation |
| Gestion des devises | 🟡 draft — validation par l'exploitation |
| Synchronisation, sauvegarde et restauration chiffrées | 🟡 draft — validation par l'exploitation |
| Espace expert-comptable | 🟡 draft — validation par l'exploitation |
| Application desktop (Electron) & MCP local | 🟡 draft — validation par l'exploitation |

Légende : 🔴 idée / non started · 🟡 draft (validation par l'exploitation) ·
🟢 en cours de validation · ✅ stable.

## Cas d'usage du MCP

Le serveur MCP local (HTTP `127.0.0.1`, app Electron) expose ses outils à un LLM
externe, avec les mêmes contrôles d'accès que l'IHM selon le rôle — et sans
jamais pouvoir valider une écriture. Cas d'usage concrets :

- **Audit automatisé du grand livre** : l'agent interroge `list_ecritures`
  (filtres date, journal, compte, tiers, montant, état) pour détecter anomalies,
  lettrages manquants ou écritures incohérentes, et produit un rapport.
- **Revue des propositions en masse** : `list_propositions` puis
  `corriger_proposition` (rôle expert-comptable) pour corriger des dizaines de
  lignes proposées par l'OCR/LLM en une passe, avec idempotence (clés métier).
- **Proposition de compte à la demande** : via l'outil de tool-calling du LLM
  (EF-44), le compte suggéré s'appuie sur l'apprentissage des validations
  passées.
- **Lecture de documents pour analyse** : `lire_document` alimente l'agent en
  pièces justificatives sans les sortir de la machine.
- **Benchmark et évaluation** : rejouer des scénarios LLM contre l'application
  (`tools/benchmark_mcp.py`) pour mesurer la qualité des propositions avant
  mise en production.
- **Automatisation supervisée** : dans tous les cas, l'agent prépare et propose,
  l'expert-comptable valide — le MCP refuse de passer une écriture à l'état
  « validé ».

## Business model

La société qui sera créée pour porter Flow se rémunérera sur la **capacité de
sauvegarde** — le service à valeur sûre et juridiquement solide (coffre-fort
chiffré, restauration, historique) — ainsi que sur les **dons** de ses
utilisateurs, et non sur la saisie ou les traitements comptables, qui sont
gratuits et locaux. Côté évolutions, la tendance est la
même que pour la saisie comptable : le développement logiciel devient accessible
à tous, et Flow l'assume — **le code est ouvert et customisable à souhait**.
Chaque cabinet peut adapter, étendre ou spécialiser l'outil pour ses clients,
sans dépendre d'un éditeur pour chaque évolution.

## Architecture

```
┌──────────────────────────┐   HTTPS   ┌──────────────────────────────┐
│  Navigateur (offline)    │ ◄───────► │  Flask — coffre-fort aveugle │
│  ├─ IndexedDB (clair)    │  blob     │  ├─ auth + sel PBKDF2       │
│  ├─ clé AES dérivée du   │  chiffré  │  ├─ vault: blob chiffré      │
│  │   mot de passe        │  AES-GCM  │  │   + historique chiffré    │
│  ├─ traitements locaux   │           │  ├─ proxy OCR/LLM zéro rétention│
│  │   (grand livre, CR,    │           │  └─ passerelle EDI Teledec   │
│  │   bilan, IS, TVA, FEC) │           │       (XML généré client-side)│
│  └─ Service Worker       │           │  data/vault.db               │
└──────────────────────────┘           └──────────────────────────────┘
```

- **Client role**: everything. Entry, FEC import, accounting treatments (grand
  livre, compte de résultat, bilan, IS, TVA), liasse generation all run in the
  browser on IndexedDB. The AES key is derived from the user password (PBKDF2,
  100k iterations, server-provided salt) and never leaves the browser; after a
  page reload the user re-enters the password to unlock the vault.
- **Server role**: authentication, encrypted blob storage/sync (`/api/sync`,
  `/api/db`, `/api/sync/pull`, SSE `/api/sync/events`, `/api/history`,
  `/api/restore/<id>` — restore is blind, the server copies blobs without
  decrypting), plus zero-retention proxies: OCR/LLM (`/api/banque/ocr`,
  `/api/liasse/pdf-to-xml` — nothing is stored) and the Teledec EDI gateway
  (`/api/cerfa/<type>/transmettre` — only the receipt is kept). The server
  **cannot read any accounting data**.
- **FEC import**: client-side parser (`app/static/js/fec.js`) accepting both
  formats allowed by article A.47 A-1 du LPF: flat text (UTF-8, tab or `|`
  separator, 18 fields, dates AAAAMMJJ, comma decimals) or XML conforming to
  the official XSD schemas (`<comptabilite><exercice><journal><ecriture><ligne>`),
  deduplicated on journal + écriture number + compte + montant + libellé.

## Documentation

- [Document d'exigences — Édition des écritures](docs/exigences-edition-ecritures.md) (document vivant) — contient en section 1 la **règle d'architecture absolue** : toute la comptabilité est côté client (JS/IndexedDB, chiffré) ; le serveur ne stocke que des blobs chiffrés et n'a aucune logique métier comptable en Python.

## Run

```bash
pip install -r requirements.txt
python run.py          # http://127.0.0.1:5000
```

## Déploiement Docker

```bash
export FLASK_SECRET_KEY=$(python -c "import secrets;print(secrets.token_hex(32))")
scripts/docker-compose.sh            # build + up -d (service flow + updater)
```

- **Données** : un seul point de montage dédié, le volume nommé `flow-data` monté
  sur `/data` dans le conteneur (users.db, vault.db, `cabinets/…`).
- **Mise à jour automatique** : le service `updater` scrute
  `https://github.com/johaahn/flow` (branche `main`, intervalle
  `FLOW_UPDATE_INTERVAL`, défaut 300 s) ; à chaque nouveau commit il reconstruit
  l'image depuis le code frais et redémarre `flow`.
- **Variante démo (optionnelle, env uniquement)** : `FLOW_DEMO_RESET=1` — à chaque
  mise à jour automatique, la base est écrasée par la variante de démonstration
  régénérée (`tools/build_demo_db.py --reset`). Compte de démo :
  `FLOW_DEMO_EMAIL` (défaut `demo@flow.local`) / `FLOW_DEMO_PASSWORD` (défaut
  `demo-demo-demo`). Le blob reste chiffré zéro connaissance : le serveur ne peut
  pas lire les données de démo.
- Commandes usuelles : `scripts/docker-compose.sh logs -f flow`,
  `scripts/docker-compose.sh down` (ajoutez `-v` pour supprimer aussi les
  volumes, donc les données).

## Backend tests (pytest)

```bash
python -m pytest tests/ -q
```

## AI-driven UI tests (`ai-ui-tests/`)

Three-layer test pyramid for the web UI:

| Layer | Tool | Purpose |
|---|---|---|
| Unit | Vitest | pure logic, no browser, deterministic |
| E2E deterministic | Playwright | scripted critical path |
| E2E agentic | Playwright MCP | an AI "sees" the page (accessibility snapshot) and "clicks" via natural language |

```bash
cd ai-ui-tests
npm install
npm run test:unit      # Vitest
npm run test:e2e       # Playwright headless
npm run test:e2e:ui    # Playwright UI mode
npm run demo           # serve the demo on http://localhost:5173
npm run agent:check    # autonomous agent loop (requires OPENAI_API_KEY)
```

Golden rules for the agentic layer: the final assertion is always
deterministic (Playwright/Vitest), never the LLM's judgment; cap the number of
steps with timeouts; prefer the accessibility snapshot over screenshots.
