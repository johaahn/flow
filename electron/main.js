// Processus main Electron (EF-24) : app 100 % locale.
// - UI : serveur HTTP local (127.0.0.1) qui rend les templates existants
// - MCP : serveur HTTP JSON-RPC sur 127.0.0.1 (jamais exposé publiquement)
// - Données : store local persistant (electron/store.js)
// Le serveur Flask distant n'est contacté que pour sync/backup/EDI (rôles réduits).

import { app, BrowserWindow, ipcMain } from 'electron';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createStore } from './store.js';
import { createMcpServer, MCP_HOST } from './mcp-server.js';
import { createUiServer } from './ui-server.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');

let mainWindow = null;
let mcp = null;
let ui = null;
let mcpPort = 0;
let uiPort = 0;

async function startServers() {
  const dataDir = join(app.getPath('userData'), 'data');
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
  if (mcp) await mcp.close();
  if (ui) await ui.close();
});
