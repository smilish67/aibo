const { contextBridge, ipcRenderer } = require('electron')
if (process.isMainFrame)
  contextBridge.exposeInMainWorld('aiboPC', {
    pickDirectory: (purpose) => ipcRenderer.invoke('aibo:choose-folder', purpose),
    revealArea: (workspaceId, projectId, areaId) =>
      ipcRenderer.invoke('aibo:reveal-area', workspaceId, projectId, areaId),
    revealLibrary: (type) => ipcRenderer.invoke('aibo:reveal-library', type)
  })
