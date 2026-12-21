const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('paretoApiToken', () => ipcRenderer.invoke('pareto-api-token'));

contextBridge.exposeInMainWorld('paretoAISettings', {
  get: () => ipcRenderer.invoke('ai-settings:get'),
  save: settings => ipcRenderer.invoke('ai-settings:save', settings),
  reset: () => ipcRenderer.invoke('ai-settings:reset'),
});
