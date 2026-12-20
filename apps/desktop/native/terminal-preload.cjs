// Standalone or concatenated into the sandboxed local desktop preload.
;(() => {
  if (!process.isMainFrame) return
  const { contextBridge, ipcRenderer } = require('electron')
  const channel = 'aibo:terminal'
  const subscribers = new Map()
  ipcRenderer.on(channel, (_event, id, message) => {
    const callback = subscribers.get(id)
    if (!callback) return
    if (message.type !== 'ready' && message.type !== 'data') subscribers.delete(id)
    callback(message)
  })
  contextBridge.exposeInMainWorld('aiboTerminal', {
    open({ projectId, areaId, tabId }, cols, rows, callback) {
      if (typeof callback !== 'function') throw new TypeError()
      const id = crypto.randomUUID()
      const send = (op, ...args) => {
        if (subscribers.has(id)) ipcRenderer.send(channel, op, id, ...args)
      }
      subscribers.set(id, callback)
      send('open', { projectId, areaId, tabId }, cols, rows)
      return {
        write: (text) => send('write', text),
        resize: (cols, rows) => send('resize', cols, rows),
        ack: (count) => send('ack', count),
        close() {
          send('close')
          subscribers.delete(id)
        }
      }
    }
  })
})()
