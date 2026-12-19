// Included in the trusted local window's sandboxed preload only.
;(() => {
  if (
    !process.isMainFrame ||
    location.protocol !== 'http:' ||
    location.hostname !== '127.0.0.1' ||
    location.pathname !== '/'
  )
    return
  const { contextBridge, ipcRenderer } = require('electron')
  const channel = 'aibo:web'
  const listeners = new Map()
  ipcRenderer.on(channel, (_event, id, message) => listeners.get(id)?.(message))
  contextBridge.exposeInMainWorld('aiboWeb', {
    listen(id, listener) {
      listeners.set(id, listener)
      return () => listeners.delete(id)
    },
    navigate: (id, url) => ipcRenderer.send(channel, id, 'navigate', url),
    command: (id, action) => ipcRenderer.send(channel, id, action),
    place: (id, bounds) => ipcRenderer.send(channel, id, 'place', bounds),
    close: (id) => ipcRenderer.send(channel, id, 'close')
  })
})()
