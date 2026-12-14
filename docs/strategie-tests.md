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
| App Electron (MCP HTTP local, store, rendu UI) | Vitest | `cd ai-ui-tests && npx vitest run` (fichier `mcp-server.test.js`) | serveur MCP 127.0.0.1 : tools/list, schémas, rôles, idempotence, rapport cohérence, rendu templates |
| E2E navigateur (prévu) | Playwright/MCP piloté par IA | à définir | parcours complet multi-fenêtres |

Règles :
- **122 tests pytest + 105 tests vitest** doivent rester verts à chaque commit (2026-12-13, mis à jour v2.12 :
  83 + 3 tests d'intégration app local x2 postes ↔ serveur dans
  `tests/test_integration_applocal_serveur.py`, + 12 tests du serveur MCP Electron
  dans `tests/unit/mcp-server.test.js`).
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
- LLM mocké par `monkeypatch` sur `app.llm.generate` + env `FLOW_LLM_MODE`/`FLOW_LLM_ENDPOINT`.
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
assert c.get("/api/banque/lignes").get_json()["ok"]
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
