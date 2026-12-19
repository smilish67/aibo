const { WebContentsView, session } = require('electron')
const { randomUUID } = require('node:crypto')
const { desktop } = require('./policy.cjs')

const channel = 'aibo:web'
const deny = (event) => event.preventDefault()

// Reject by port on every hostname, including redirects, WebSockets and DNS aliases.
// Only subresources can use non-navigation URLs or upgrade to a WebSocket.
function networkPolicy(origin) {
  const reserved = new Set(['4310', '4317', new URL(origin).port])
  return (value, resource = false) => {
    if (typeof value !== 'string' || (!resource && value.length > 4096)) return false
    if (resource && /^(data|blob):/.test(value)) return true
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return (
      (/^https?:$/.test(url.protocol) || (resource && /^wss?:$/.test(url.protocol))) &&
      !url.username &&
      !url.password &&
      !reserved.has(url.port) &&
      (resource || url.href.length <= 4096)
    )
  }
}

function newView(allowed) {
  const ses = session.fromPartition('aibo-web-' + randomUUID(), { cache: false })
  ses.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  ses.setPermissionCheckHandler(() => false)
  ses.setDevicePermissionHandler(() => false)
  ses.setDisplayMediaRequestHandler((_request, reply) => reply({}))
  ses.on('will-download', deny)
  ses.webRequest.onBeforeRequest(({ url, resourceType }, reply) =>
    reply({ cancel: !allowed(url, resourceType !== 'mainFrame' && resourceType !== 'subFrame') })
  )
  const view = new WebContentsView({
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: false,
      disableDialogs: true,
      navigateOnDragDrop: false,
      spellcheck: false
    }
  })
  const wc = view.webContents
  wc.setAudioMuted(true)
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))
  wc.on('will-attach-webview', deny)
  wc.on('will-prevent-unload', deny)
  wc.on('login', (event, _details, _info, reply) => {
    event.preventDefault()
    reply()
  })
  wc.on('select-client-certificate', (event, _url, _list, reply) => {
    event.preventDefault()
    reply()
  })
  wc.once('destroyed', () => {
    ses.webRequest.onBeforeRequest((_request, reply) => reply({ cancel: true }))
    void ses.closeAllConnections().catch(() => {})
    void ses.clearData().catch(() => {})
  })
  return view
}

function fit(win, rect) {
  if (!rect) return
  const { x, y, width, height } = rect
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0)
    return
  const zoom = win.webContents.getZoomFactor()
  const [w, h] = win.getContentSize()
  const left = Math.ceil(x * zoom),
    top = Math.ceil(y * zoom)
  const right = Math.min(w, Math.floor((x + width) * zoom))
  const bottom = Math.min(h, Math.floor((y + height) * zoom))
  if (right > left && bottom > top) return { x: left, y: top, width: right - left, height: bottom - top }
}

function installWeb(win, origin) {
  const host = win.webContents
  const allowed = networkPolicy(origin)
  const tabs = new Map()
  let visible

  function hide(tab) {
    if (tab !== visible || !tab) return
    visible = undefined
    if (!tab.wc.isDestroyed()) tab.wc.setAudioMuted(true)
    if (!win.isDestroyed()) win.contentView.removeChildView(tab.view)
  }
  function close(tab) {
    hide(tab)
    tabs.delete(tab.id)
    if (!tab.wc.isDestroyed()) tab.wc.close({ waitForBeforeUnload: false })
  }
  function clear() {
    for (const tab of tabs.values()) close(tab)
  }
  function trusted() {
    return !host.isDestroyed() && desktop(host.getURL(), origin)
  }
  function send(id, message) {
    if (trusted()) host.send(channel, id, message)
  }
  function create(id) {
    const view = newView(allowed)
    const wc = view.webContents
    const history = wc.navigationHistory
    const tab = { id, view, wc, url: '', error: '', loading: false }
    tabs.set(id, tab)
    function update() {
      if (tabs.get(id) !== tab || wc.isDestroyed()) return
      send(id, {
        type: 'state',
        url: tab.url,
        loading: tab.loading,
        error: tab.error,
        back: history.canGoBack(),
        forward: history.canGoForward()
      })
    }
    function fail(error) {
      tab.error = error
      tab.loading = false
      hide(tab)
      update()
    }
    function guard(event) {
      if (allowed(event.url)) return
      event.preventDefault()
      if (event.isMainFrame) fail('blocked')
    }
    wc.on('will-frame-navigate', guard)
    wc.on('will-redirect', guard)
    wc.on('did-start-navigation', ({ url, isMainFrame }) => {
      if (!isMainFrame || !allowed(url)) return
      tab.url = url
      tab.error = ''
      tab.loading = true
      update()
    })
    function commit(url) {
      if (!allowed(url)) return fail('blocked')
      if (tab.url === url && !tab.loading && !tab.error) return
      tab.url = url
      tab.loading = false
      tab.error = ''
      update()
    }
    wc.on('did-navigate', (_event, url) => commit(url))
    wc.on('did-navigate-in-page', (_event, url, main) => {
      if (main) commit(url)
    })
    wc.on('did-fail-load', (_event, code, _text, url, main) => {
      if (!main || code === -3 || tab.error) return
      if (allowed(url)) tab.url = url
      fail('load')
    })
    wc.on('did-stop-loading', () => {
      if (tab.error) return
      const current = wc.getURL()
      if (allowed(current)) commit(current)
      else fail('load')
    })
    wc.on('render-process-gone', () => fail('load'))
    wc.once('destroyed', () => {
      if (tabs.get(id) === tab) {
        hide(tab)
        tabs.delete(id)
        send(id, {
          type: 'state',
          url: tab.url,
          error: 'load',
          loading: false,
          back: false,
          forward: false
        })
      }
    })
    wc.on('before-input-event', (event, input) => {
      if (visible !== tab || input.type !== 'keyDown' || input.isComposing) return
      const key = input.key.toLowerCase()
      const mod = input.control || input.meta
      if (
        !(mod && !input.alt && /^(l|r|t|w|tab|k|n|[1-9])$/.test(key)) &&
        !(input.alt && !mod && /^(arrowleft|arrowright)$/.test(key)) &&
        key !== 'f5'
      )
        return
      event.preventDefault()
      if (input.isAutoRepeat) return
      if (!['r', 'f5', 'arrowleft', 'arrowright'].includes(key)) host.focus()
      send(id, {
        type: 'key',
        key: input.key,
        ctrlKey: input.control,
        metaKey: input.meta,
        shiftKey: input.shift,
        altKey: input.alt
      })
    })
    tab.navigate = (url) => {
      tab.url = url
      tab.error = ''
      tab.loading = true
      update()
      void wc.loadURL(url).catch((e) => {
        if (e.code !== 'ERR_ABORTED' && tab.url === url && !tab.error) fail('load')
      })
    }
    return tab
  }

  host.ipc.on(channel, (event, id, action, value) => {
    if (
      event.sender !== host ||
      !trusted() ||
      !event.senderFrame ||
      event.senderFrame !== host.mainFrame ||
      event.senderFrame.origin !== origin ||
      !desktop(event.senderFrame.url, origin) ||
      typeof id !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(id)
    )
      return
    const tab = tabs.get(id)
    if (action === 'navigate') {
      if (!allowed(value) || (!tab && tabs.size >= 128)) return send(id, { type: 'rejected' })
      ;(tab ?? create(id)).navigate(new URL(value).href)
      return
    }
    if (!tab) return
    const { view, wc } = tab
    const history = wc.navigationHistory
    switch (action) {
      case 'close':
        return close(tab)
      case 'place': {
        const bounds = fit(win, value)
        if (!bounds || tab.error) return hide(tab)
        view.setBounds(bounds)
        if (visible !== tab) {
          hide(visible)
          win.contentView.addChildView(view)
          visible = tab
          wc.setAudioMuted(false)
        }
        return
      }
      case 'focus':
        if (visible === tab) wc.focus()
        return
      case 'back':
        if (history.canGoBack()) history.goBack()
        return
      case 'forward':
        if (history.canGoForward()) history.goForward()
        return
      case 'stop':
        wc.stop()
        return
      case 'reload':
        wc.reload()
        return
      case 'hardReload':
        wc.reloadIgnoringCache()
    }
  })
  host.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
    if (isMainFrame && !isSameDocument) clear()
  })
  host.on('render-process-gone', clear)
  host.once('destroyed', clear)
  win.once('closed', clear)
}
module.exports = { installWeb }
