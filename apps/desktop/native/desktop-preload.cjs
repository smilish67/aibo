const { contextBridge, ipcRenderer } = require('electron')
if (process.isMainFrame) {
  contextBridge.exposeInMainWorld('aiboPC', {
    welcome: (action) => ipcRenderer.invoke('aibo:pc-welcome', action),
    pickDirectory: (purpose) => ipcRenderer.invoke('aibo:choose-folder', purpose),
    revealArea: (workspaceId, projectId, areaId) =>
      ipcRenderer.invoke('aibo:reveal-area', workspaceId, projectId, areaId),
    revealLibrary: (type, workspaceId) => ipcRenderer.invoke('aibo:reveal-library', type, workspaceId),
    openPage: (name) => ipcRenderer.invoke('aibo:open-page', name)
  })
  contextBridge.exposeInMainWorld('aiboOutside', {
    tell: (what, value) => ipcRenderer.send('aibo:outside', what, value),
    listen(listener) {
      const hear = (_event, now) => listener(now)
      ipcRenderer.on('aibo:outside', hear)
      return () => ipcRenderer.off('aibo:outside', hear)
    }
  })
}
