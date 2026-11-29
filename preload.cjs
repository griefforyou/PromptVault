const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vault', {
  loadDrafts: () => ipcRenderer.invoke('draft:load'),
  saveDrafts: (drafts) => ipcRenderer.invoke('draft:save', drafts),
  setDraftsDirty: (dirty) => ipcRenderer.invoke('draft:dirty', dirty),
  copyText: (text) => ipcRenderer.invoke('clipboard:write', text),
  loadData: () => ipcRenderer.invoke('data:load'),
  getNotice: () => ipcRenderer.invoke('data:notice'),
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
