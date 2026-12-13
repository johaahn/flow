# flow

Intelligent accounting software for French companies — a Flask web app with an
offline-first client: one SQLite database per client stored on the server, local
persistence in the browser, change-block sync on reconnect, and history with
point-in-time restore.

## Architecture

```
┌──────────────┐   HTTPS    ┌──────────────────────────────┐
│  Navigateur  │ ◄────────► │  Flask                       │
│  (offline)   │  sync API  │  ├─ auth (session)            │
│  IndexedDB   │            │  ├─ /api/db, /api/sync      │
│  Service SW  │            │  ├─ /api/fec/import         │
│               │            │  ├─ /api/history, /api/restore│
└──────────────┘            │  └─ data/client_<user>.db    │
                            │       (une base SQLite / client)│
                            └──────────────────────────────┘
```

- **Server role**: authentication + storage only. Each client gets its own SQLite
  file under `data/`. Every sync archives a snapshot into the client DB's
  `history` table before applying change blocks, enabling restore.
- **Client role**: all accounting entry happens locally (IndexedDB), surviving
  PC restarts. Pending modifications are queued as **change blocks**
  (`insert_ecriture`, `update_ecriture`, `delete_ecriture`, `insert_compte`,
  `insert_journal`) and pushed to `/api/sync` when connectivity returns.
  A Service Worker caches the app shell for offline use.
- **FEC import**: `/api/fec/import` accepts a *Fichier des Écritures Comptables*
  in either format allowed by article A.47 A-1 du LPF: flat text (UTF-8,
  tab or `|` separator, 18 fields, dates AAAAMMJJ, comma decimals) or XML
  conforming to the official XSD schemas published on impots.gouv.fr
  (`<comptabilite><exercice><journal><ecriture><ligne>`). Lines are inserted
  without duplicates (unique key on journal + écriture number + compte +
  montant + libellé, shared across both formats), and each imported file is
  archived in `fec_imports`.

## Documentation

- [Document d'exigences — Édition des écritures](docs/exigences-edition-ecritures.md) (document vivant)

## Run

```bash
pip install -r requirements.txt
python run.py          # http://127.0.0.1:5000
```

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
