# Stratégie de test de Flow

Ce document fige la stratégie de test afin qu'elle soit **conservée telle quelle** lors de la
migration vers l'application locale Electron (EF-24). Toute nouvelle fonctionnalité doit
s'inscrire dans l'une de ces couches.

## 1. Pyramide de tests

| Couche | Outil | Commande | Couvre |
|---|---|---|---|
| Backend API / base / sync | pytest | `python -m pytest tests/ -q` | endpoints `/api/*`, schéma et migrations, protocole sync (hash chaîné, merge), rôles, FEC, banque/documents, traitements, versioning |
| IHM (unitaire, sans navigateur) | Vitest | `cd ai-ui-tests && npx vitest run` | logique JS (grille éditable, filtres, autocomplétion, merge, thème) + **méta-test EF-16** : chaque élément interactif du template a un id unique et un test unitaire |
| Smoke local | client de test Flask | script inline (voir §4) | l'app démarre, register/login, pages, endpoints clés répondent |
| Intégration app local ↔ serveur | pytest | `tests/test_integration_applocal_serveur.py` | 2 postes locaux synchronisés via le serveur (push/pull, merge LWW, idempotence, handshake v7, convergence, hash en clair) |
| App Electron (MCP HTTP local, store, chaîne LLM mockée) | `node --test` (natif, sans dépendance) | `cd electron && node --test llm-chain.test.js` | serveur MCP 127.0.0.1 : tools/list, schémas, rôles, outil `proposer_compte` (EF-43), chaîne LLM externe mockée de bout en bout (EF-44) |
| E2E navigateur (prévu) | Playwright/MCP piloté par IA | `cd ai-ui-tests && npm run test:e2e` (job CI `ui`) | parcours complet multi-fenêtres |

Règles :
- Les tests pytest (`python -m pytest tests/ -q`) et les tests Electron
  (`cd electron && node --test llm-chain.test.js`) doivent rester verts à chaque commit.
- Le job CI `ui` installe Python + `requirements.txt` **avant** les tests e2e Playwright
  (le serveur web de test `scripts/serve-e2e.py` importe flask — v2.31 : flask manquait,
  le job échouait systématiquement, y compris sur `main`).
- Un job CI `electron` exécute les tests `node --test` du dossier `electron/`.
- `ai-ui-tests/package-lock.json` généré par `npm install --no-save vitest` reste **non versionné**.
- Chaque exigence EF-xx du document d'exigences cite son test de vérification.

## 2. Migration Electron : ce qui est conservé

- Les tests pytest continuent de cibler la **logique métier** (modules `app/*.py` embarqués dans
  le binaire Electron via un sous-processus local, ou réécrits en TS — la couverture doit être
  équivalente, test par test).
- Les tests vitest continuent de couvrir le JS de l'IHM ; le méta-test EF-16 (id unique + test
  par élément) s'applique identiquement aux templates Electron.
- Le protocole de sync (blocs, hash chaînés, merge) est testé **côté client et côté serveur**
  indépendamment du transport.

## 3. Conventions

- Fixtures `tests/conftest.py` : `client`, `auth_client` (register `jui@example.com`).
- LLM mocké par `monkeypatch` sur `app.llm.generate` + env `FLOW_LLM_MODE`/`FLOW_LLM_ENDPOINT` ;
  côté Electron, chaîne LLM externe mockée via `FLOW_LLM_MOCK=1` (`electron/llm-chain.js`, EF-44).
- Les payloads de sync embarquent `SCHEMA_VERSION` importé de `app.db_manager`.
- PDF de test générés à la volée (`app.pdf.make_pdf`).

## 4. Smoke test local (référence)

```python
import tempfile
from app import create_app
app = create_app(data_dir=tempfile.mkdtemp())
c = app.test_client()
c.post("/register", json={"username": "smoke@example.com", "password": "supersecret"})
assert c.get("/").status_code == 200            # page accueil (auth)
assert c.get("/api/db").get_json()["ok"]         # base client
assert c.post("/api/sync", json={"schema_version": 7, "blocks": []}).get_json()["ok"]
assert c.get("/api/schema").get_json()["ok"]
assert c.get("/api/banque/ocr").status_code in (200, 400, 401)  # endpoint présent (POST attendu)
```

Lancement manuel : `FLOW_DATA_DIR=/tmp/flow python run.py` puis `http://127.0.0.1:5000`.

## 5. Procédure de debug du Python embarqué dans Electron (V-ARC-7)

| Symptôme | Outil de debug |
|---|---|
| Comportement comptable erroné | Hors Electron : `FLOW_DATA_DIR=/tmp/flow-debug python run.py` + `python -m pytest tests/ -q`, debug VS Code/debugpy sur `run.py` |
| Lancement/affichage dans Electron | `electron --inspect=9229 .` puis `chrome://inspect` (main process) ; `ELECTRON_ENABLE_LOGGING=1` pour la console renderer |
| Sous-processus Python lancé par Electron | `FLOW_DEBUG=1` + `FLOW_LOG=/tmp/flow-python.log` → log du spawn (commande, ports, chemins), puis `tail -f` |
| Pont MCP (LLM ↔ app) | HTTP manuel : `curl -s http://127.0.0.1:<port>/ -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'` ou tests `mcp-server.test.js` |

Règle : lancer `python -m pytest tests/ -q` et `npx vitest run` avant tout debug — si vert,
le bug est dans le pont Electron ↔ Python, pas dans la logique métier.

## 6. Couverture E2E obligatoire de chaque exigence (traçabilité EF → test E2E)

Toute exigence EF-xx livrée doit être **garantie par au moins un test E2E vert en CI** ;
sans lui, l'exigence n'est pas considérée comme faite. Cette section fige ce qu'il faut
écrire dans la spécification pour rendre cette garantie vérifiable.

### 6.1 Ce qu'il faut écrire dans le document d'exigences

Chaque exigence EF-xx comporte au moins une **règle de vérification** `V-XXX-n` rédigée
sous forme de scénario observable :

- format **Given / When / Then** (contexte initial → action de l'utilisateur → résultat
  attendu), ou critère d'acceptation binaire : état observable de l'IHM, réponse API, ou
  donnée en IndexedDB — jamais « ça marche » ou « rapide » sans seuil chiffré ;
- au minimum **un cas nominal** par exigence ; les cas d'erreur et cas limites (champ
  vide, droits insuffisants, doublon, OCR indisponible, timeout réseau) sont ajoutés dès
  qu'ils existent côté métier.

### 6.2 Nommage et localisation du test E2E

- Fichier : `ai-ui-tests/tests/e2e/us-<domaine>.spec.ts` (un domaine par grande
  fonctionnalité).
- Un test Playwright par scénario : `test('US-<DOMAINE>-<n> : <libellé du scénario>', ...)`.
- Chaque test cite l'EF couvert en commentaire (`// EF-57 : ...`) ; chaque EF cite en
  retour le `US-*` qui le garantit. Matrice de traçabilité tenue dans
  `docs/tracabilite-ef-e2e.md` : tableau `EF-xx → us-*.spec.ts → test → statut`.

### 6.3 Règles de déterminisme

- L'assertion finale est toujours **déterministe** (sélecteur Playwright, état IndexedDB,
  réponse API) — jamais le jugement du LLM (couche agentique = exploration uniquement,
  cf. règles dorées du README).
- Données isolées par test : utilisateur dédié créé via l'API admin, séquenceur `seq`,
  stores vidés en début de test ; aucun test ne dépend d'un autre, ordre indifférent.
- Attente sur condition (`expect(locator).toBeVisible()`), pas de `waitForTimeout` sauf
  justification documentée dans le test.

### 6.4 Gate CI (Definition of Done)

- Le job CI `ui` (`npm run test:e2e`) est **obligatoire** : merge bloqué tant qu'il
  n'est pas vert.
- Toute PR qui ajoute ou modifie une EF-xx doit : (1) mettre à jour le document
  d'exigences (règle `V-XXX-n` + lien `US-*`), (2) ajouter ou modifier le test E2E
  correspondant, (3) passer le job `ui`.
- Régression : si un test E2E existant échoue, la PR est bloquée — on corrige le code ou
  le test, on ne supprime pas le test.

### 6.5 Règles de merge (obligatoires)

1. Tout module client modifié doit passer le test unitaire `imports-exports`
   (`ai-ui-tests/tests/unit/imports-exports.test.js`, exécuté par `npm run test:unit`) :
   aucun import nommé sans export correspondant — sinon le bundle plante au chargement
   et tous les tests e2e bloquent.
2. Ne jamais baisser les timeouts Playwright ni réintroduire de `waitForTimeout` dans les
   specs e2e : attentes sur état + mode `FLOW_E2E` + helpers déterministes
   (`syncUntilDone`, `logout`).
3. Avant toute PR touchant `app/static/js` ou les routes de données : `pytest` +
   `npm run test:unit` + suite e2e flask complète en local.
4. Rebase systématique sur `main` avant merge (les correctifs e2e vivent sur main).
5. **Si `main` est en erreur (CI rouge sur main), correction automatique obligatoire
   avant tout merge** : aucun merge tant que main n'est pas vert — on corrige d'abord,
   on ne merge pas par-dessus une main cassée.
