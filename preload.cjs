const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vault', {
  loadData: () => ipcRenderer.invoke('data:load'),
  saveData: (data) => ipcRenderer.invoke('data:save', data),
  exportData: (data) => ipcRenderer.invoke('data:export', data),
  importData: () => ipcRenderer.invoke('data:import'),
  getDir: () => ipcRenderer.invoke('data:get-dir'),
  getDataInfo: () => ipcRenderer.invoke('data:get-info'),
  setDir: () => ipcRenderer.invoke('data:set-dir'),
  diffLines: (a, b) => ipcRenderer.invoke('diff:lines', a, b),
  diffWords: (a, b) => ipcRenderer.invoke('diff:words', a, b),
  diffWordsBatch: (pairs) => ipcRenderer.invoke('diff:words-batch', pairs)
});
