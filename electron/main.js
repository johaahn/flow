// Processus main Electron (EF-24) : app 100 % locale.
// - UI : serveur HTTP local (127.0.0.1) qui rend les templates existants
// - MCP : serveur HTTP JSON-RPC sur 127.0.0.1 (jamais exposé publiquement)
// - Données : store local persistant (electron/store.js)
// Le serveur Flask distant n'est contacté que pour sync/backup/EDI (rôles réduits).

import { app, BrowserWindow, ipcMain } from 'electron';
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createStore } from './store.js';
import { createMcpServer, MCP_HOST } from './mcp-server.js';
import { createUiServer } from './ui-server.js';
import { syncWithServers } from './sync-client.js';
import { createPropositionChain, createHttpLlm, createMockLlm, mcpCaller } from './llm-chain.js';

// V-ARC-7 : mode debug — FLOW_DEBUG=1 journalise le spawn du sous-processus Python
// (commande, args, ports, chemins) dans FLOW_LOG (défaut : userData/flow-debug.log)
// et active ELECTRON_ENABLE_LOGGING pour la console renderer.
const DEBUG = process.env.FLOW_DEBUG === '1';
const LOG_FILE = process.env.FLOW_LOG || join(app?.getPath?.('userData') || '.', 'flow-debug.log');

function debugLog(...args) {
  if (!DEBUG) return;
  const line = `[${new Date().toISOString()}] ${args.join(' ')}\n`;
  try { appendFileSync(LOG_FILE, line); } catch { /* log best-effort */ }
  console.log('[flow-debug]', ...args);
}

// Sous-processus Python local (logique métier embarquée, option 1) : lancé sur
// 127.0.0.1 uniquement, journalisé en mode debug.
let pythonProc = null;

function startPythonBackend(pythonBin = process.env.FLOW_PYTHON || 'python', port = 5057) {
  const script = join(repoRoot, 'run.py');
  const env = { ...process.env, FLOW_DATA_DIR: join(app.getPath('userData'), 'data'), FLOW_PORT: String(port) };
  debugLog('spawn python:', pythonBin, script, 'port', port, 'dataDir', env.FLOW_DATA_DIR);
  pythonProc = spawn(pythonBin, [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  pythonProc.stdout.on('data', (d) => debugLog('python stdout:', String(d).trim()));
  pythonProc.stderr.on('data', (d) => debugLog('python stderr:', String(d).trim()));
  pythonProc.on('exit', (code) => debugLog('python exit code:', code));
  return pythonProc;
}

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');

let mainWindow = null;
let mcp = null;
let ui = null;
let mcpPort = 0;
let uiPort = 0;

let storePassword = process.env.FLOW_STORE_PASSWORD || null;
let activeStore = null;

async function startServers() {
  const dataDir = join(app.getPath('userData'), 'data');
  if (DEBUG) debugLog('startServers dataDir=', dataDir);
  if (process.env.FLOW_EMBED_PYTHON !== '0') startPythonBackend();
  // Store chiffré au repos si un mot de passe est fourni (zéro connaissance)
  activeStore = createStore(join(dataDir, 'flow-local.json'), { password: storePassword });

  mcp = createMcpServer({ store, host: MCP_HOST, port: 0 });
  mcpPort = await mcp.listen();

  ui = createUiServer({
    templatesDir: join(repoRoot, 'app', 'templates'),
    staticDir: join(repoRoot, 'app', 'static'),
    user: app.getPath('userData'),
  });
  uiPort = await ui.listen(0, MCP_HOST);
  return activeStore;
}

async function createWindow() {
  await startServers();
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  await mainWindow.loadURL(`http://${MCP_HOST}:${uiPort}/`);
}

app.whenReady().then(() => {
  ipcMain.handle('flow:mcp-port', () => mcpPort);
  ipcMain.handle('flow:ui-port', () => uiPort);
  ipcMain.handle('flow:version', () => app.getVersion());
  // Maj dynamique : le renderer demande le rechargement de l'app après notification.
  ipcMain.handle('flow:reload', () => { if (mainWindow) mainWindow.reload(); });
  // Zéro connaissance : le renderer déverrouille le store chiffré avec le mot de passe
  ipcMain.handle('flow:unlock', (_ev, password) => {
    storePassword = password || null;
    return { ok: true };
  });
  // Synchro blob chiffré avec le(s) serveur(s) Flask (multi-serveurs :
  // ex. serveur en ligne Flow + serveur du cabinet). Si `servers` n'est pas
  // fourni, on utilise la liste configurée (persistée dans le store chiffré).
  // Chaque serveur est vérifié (api_version) avant connexion : un serveur dont
  // l'API est inférieure au minimum supporté est refusé (résultat `incompatible`).
  ipcMain.handle('flow:sync', async (_ev, { servers, serverUrl, username, password } = {}) => {
    if (!activeStore) return { ok: false, error: 'store non initialisé' };
    const list = servers?.length ? servers : activeStore.listSyncServers();
    if (list.length === 0 && serverUrl) list.push({ url: serverUrl, username, password });
    if (list.length === 0) return { ok: false, error: 'Aucun serveur de synchro configuré', results: [] };
    return syncWithServers({ servers: list, store: activeStore, username, password });
  });
  // Gestion des serveurs de synchro configurés (persistés dans le store chiffré).
  ipcMain.handle('flow:sync-servers:list', async () => {
    if (!activeStore) return { ok: false, error: 'store non initialisé' };
    return { ok: true, servers: activeStore.listSyncServers() };
  });
  ipcMain.handle('flow:sync-servers:save', async (_ev, server) => {
    if (!activeStore) return { ok: false, error: 'store non initialisé' };
    const saved = activeStore.saveSyncServer(server || {});
    if (!saved) return { ok: false, error: 'URL du serveur manquante' };
    return { ok: true, server: saved };
  });
  ipcMain.handle('flow:sync-servers:remove', async (_ev, { id } = {}) => {
    if (!activeStore) return { ok: false, error: 'store non initialisé' };
    return activeStore.removeSyncServer(id);
  });
  // Journal des actions (commits) : sync_log chaîné par hash, pour la vue Historique.
  ipcMain.handle('flow:sync-log', async (_ev, { since } = {}) => {
    if (!activeStore) return { ok: false, error: 'store non initialisé' };
    const { actions, head } = activeStore.pullActions(since || '');
    return { ok: true, actions, head };
  });
  // Proposition de compte à la demande par chaîne LLM externe (tool-calling sur le
  // MCP local). Mock si FLOW_LLM_MOCK=1, sinon endpoint chat completions externe
  // (FLOW_LLM_API_URL + FLOW_LLM_API_KEY + FLOW_LLM_MODEL_NAME).
  ipcMain.handle('flow:proposition-llm', async (_ev, payload = {}) => {
    if (!mcp) return { ok: false, error: 'serveur MCP non démarré' };
    const llm = process.env.FLOW_LLM_MOCK === '1'
      ? createMockLlm()
      : createHttpLlm({
          apiUrl: process.env.FLOW_LLM_API_URL || '',
          apiKey: process.env.FLOW_LLM_API_KEY || '',
          model: process.env.FLOW_LLM_MODEL_NAME || '',
        });
    const chain = createPropositionChain({ llm, callMcp: mcpCaller(mcp.handleRpc) });
    try {
      return await chain.run({
        libelle: String(payload.libelle || ''),
        montant: payload.montant ?? null,
        date: String(payload.date || ''),
        role: String(payload.role || 'comptable'),
      });
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', async () => {
  debugLog('will-quit');
  if (pythonProc) pythonProc.kill();
  if (mcp) await mcp.close();
  if (ui) await ui.close();
});
