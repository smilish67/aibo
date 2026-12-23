// Standalone or concatenated into the sandboxed local desktop preload.
;(() => {
  if (!process.isMainFrame) return
  const { contextBridge, ipcRenderer } = require('electron')
  const channel = 'aibo:terminal'
  const subscribers = new Map()
  ipcRenderer.on(channel, (_event, id, message) => {
    const callback = subscribers.get(id)
    if (!callback) return
    if (!['ready', 'data', 'paste'].includes(message.type)) subscribers.delete(id)
    callback(message)
  })
  const watchers = new Set()
  ipcRenderer.on('aibo:sessions', (_event, id) => {
    for (const callback of watchers) callback(typeof id === 'string' ? id : undefined)
  })
  contextBridge.exposeInMainWorld('aiboTerminal', {
    /** Called whenever the list of sessions, or what one of them says, has changed.
     * With an id someone clicked a notification and wants to see that session. */
    watch(callback) {
      if (typeof callback !== 'function') throw new TypeError()
      watchers.add(callback)
      return () => void watchers.delete(callback)
    },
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
        paste: () => send('paste'),
        ack: (count) => send('ack', count),
        seen: () => send('seen'),
        close() {
          send('close')
          subscribers.delete(id)
        }
      }
    }
  })
})()
