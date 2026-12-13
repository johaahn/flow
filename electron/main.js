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

async function startServers() {
  const dataDir = join(app.getPath('userData'), 'data');
  if (DEBUG) debugLog('startServers dataDir=', dataDir);
  if (process.env.FLOW_EMBED_PYTHON !== '0') startPythonBackend();
  const store = createStore(join(dataDir, 'flow-local.json'));

  mcp = createMcpServer({ store, host: MCP_HOST, port: 0 });
  mcpPort = await mcp.listen();

  ui = createUiServer({
    templatesDir: join(repoRoot, 'app', 'templates'),
    staticDir: join(repoRoot, 'app', 'static'),
    user: app.getPath('userData'),
  });
  uiPort = await ui.listen(0, MCP_HOST);
  return store;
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
