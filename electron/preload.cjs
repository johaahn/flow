// Preload Electron : expose un pont minimal et sûr vers le renderer.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flowLocal', {
  mcpPort: () => ipcRenderer.invoke('flow:mcp-port'),
  uiPort: () => ipcRenderer.invoke('flow:ui-port'),
  version: () => ipcRenderer.invoke('flow:version'),
  // Proposition de compte par chaîne LLM externe (MCP local) — app Electron uniquement.
  propositionLlm: (payload) => ipcRenderer.invoke('flow:proposition-llm', payload),
});
