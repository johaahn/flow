// Preload Electron : expose un pont minimal et sûr vers le renderer.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flowLocal', {
  mcpPort: () => ipcRenderer.invoke('flow:mcp-port'),
  uiPort: () => ipcRenderer.invoke('flow:ui-port'),
  version: () => ipcRenderer.invoke('flow:version'),
  // Applique une mise à jour du logiciel côté app Electron (recharge la fenêtre).
  reloadApp: () => ipcRenderer.invoke('flow:reload'),
  // Proposition de compte par chaîne LLM externe (MCP local) — app Electron uniquement.
  propositionLlm: (payload) => ipcRenderer.invoke('flow:proposition-llm', payload),
  // Multi-serveurs de synchro (serveur en ligne Flow + serveur du cabinet) :
  // liste/ajout/suppression des serveurs configurés et synchro de tous les
  // serveurs (chaque serveur est vérifié côté main : api_version minimale).
  listSyncServers: () => ipcRenderer.invoke('flow:sync-servers:list'),
  saveSyncServer: (server) => ipcRenderer.invoke('flow:sync-servers:save', server),
  removeSyncServer: (id) => ipcRenderer.invoke('flow:sync-servers:remove', { id }),
  sync: (payload) => ipcRenderer.invoke('flow:sync', payload || {}),
  // Journal des actions (commits hash-chaînés) pour la vue Historique.
  syncLog: (since) => ipcRenderer.invoke('flow:sync-log', { since }),
});
