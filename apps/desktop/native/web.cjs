const { BaseWindow, WebContentsView, session, shell } = require('electron')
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

// One ordinary browser profile: sign-ins and site data stay between launches.
// It is a different profile from Aibo's own window and shares nothing with it.
const profiles = new WeakMap()
function browser(allowed) {
  const ses = session.fromPartition('persist:aibo-web')
  const known = profiles.get(ses)
  if (known) {
    known.allowed = allowed
    return ses
  }
  const state = { allowed }
  profiles.set(ses, state)
  // Sites that check for a supported browser see the Chromium this really is.
  ses.setUserAgent(
    ses.getUserAgent().replace(/(\(KHTML, like Gecko\)).*?(Chrome\/\S+).*?(Safari\/\S+).*/, '$1 $2 $3')
  )
  const harmless = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock'])
  ses.setPermissionRequestHandler((_wc, permission, reply) => reply(harmless.has(permission)))
  ses.setPermissionCheckHandler((_wc, permission) => harmless.has(permission))
  ses.setDevicePermissionHandler(() => false)
  ses.setDisplayMediaRequestHandler((_request, reply) => reply({}))
  ses.webRequest.onBeforeRequest(({ url, resourceType }, reply) =>
    reply({ cancel: !state.allowed(url, resourceType !== 'mainFrame' && resourceType !== 'subFrame') })
  )
  return ses
}
function preferences(ses) {
  return {
    session: ses,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInSubFrames: false,
    nodeIntegrationInWorker: false,
    webviewTag: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    safeDialogs: true,
    navigateOnDragDrop: false,
    spellcheck: false
  }
}
function newView(allowed, tab) {
  const ses = browser(allowed)
  const view = new WebContentsView({ webPreferences: preferences(ses) })
  view.setBackgroundColor('#ffffff')
  // As round as its place in the app, .d-web-slot in local-web.css.
  view.setBorderRadius(8)
  guardPage(view.webContents, allowed, tab, ses)
  return view
}
function guardPage(wc, allowed, tab, ses) {
  const openTab = (url) => tab.guest?.opened(url) || tell(tab, { type: 'open', url })
  // Links meant for a new tab become a tab here. A sized popup, which sign-in
  // pages need for their answer, is a plain window of the same profile.
  wc.setWindowOpenHandler(({ url, disposition }) => {
    // Those are for the person. What Aibo sets off never puts a window on the desktop.
    const popup = disposition === 'new-window' && !tab.guest?.acting() && tab.desk
    if (popup && (url === 'about:blank' || allowed(url)))
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: tab.desk.win,
          autoHideMenuBar: true,
          webPreferences: preferences(ses)
        }
      }
    if (allowed(url)) openTab(url)
    return { action: 'deny' }
  })
  wc.on('did-create-window', (child) => {
    child.setMenu(null)
    const inside = child.webContents
    guardPage(inside, allowed, tab, ses)
    for (const name of ['will-frame-navigate', 'will-redirect'])
      inside.on(name, (event) => {
        if (!allowed(event.url)) event.preventDefault()
      })
  })
  wc.on('before-input-event', (_event, input) => {
    if (input.type !== 'keyDown' || tab.guest?.gives(input)) return
    typed?.(wc.getURL())
    touched(tab)
  })
  wc.on('input-event', (_event, { type }) => {
    if (['mouseDown', 'mouseWheel', 'touchStart'].includes(type) && !tab.guest?.acting()) touched(tab)
  })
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

function area(size) {
  const { width, height } = size ?? {}
  const sound = (n) => Number.isInteger(n) && n >= 100 && n <= 4096
  return sound(width) && sound(height) ? { width, height } : undefined
}
function layoutOf(page) {
  const size = area(page)
  const { scale, radius } = page ?? {}
  if (!size || !(scale >= 0.05 && scale <= 4) || !(radius >= 0 && radius <= 64)) return
  return { ...size, scale, radius }
}

// --- Pages -----------------------------------------------------------------------------------
// A page belongs to a tab. A window that shows the tab gives it a place, on the canvas it is seen
// as its picture, and while Aibo uses it, it goes on without any window at all.
const pages = new Map()
/** Hears where the person writes something themself. */
let typed
let stage
const roomy = { x: 0, y: 0, width: 1280, height: 860 }
/** Large enough for the picture of a page on a phone. */
const stageSize = { x: 0, y: 0, width: 1400, height: 2800 }

function tell(tab, message) {
  tab.desk?.send(tab.id, message)
}
/** The person is at a page themself, which the app around it can't see. */
function touched(tab) {
  if (Date.now() - (tab.touched ?? 0) < 200) return
  tab.touched = Date.now()
  tell(tab, { type: 'touched' })
}
function picture(tab, image) {
  if (image && !image.isEmpty()) tell(tab, { type: 'picture', image: image.toJPEG(82) })
}
// On the canvas a page keeps its layout whatever the canvas is zoomed to, and only its scale
// changes. The zoom of a page itself would belong to every tab of the same site.
function bend(tab, layout) {
  const { wc, bent } = tab
  if (wc.isDestroyed()) return
  tab.bent = layout
  const zoom = zoomOf(tab)
  tab.view.setBorderRadius(Math.round((layout?.radius ?? 0) * zoom))
  // Before its first page there is nothing to bend, and asking for it takes the whole app down.
  if (!wc.getURL()) return
  if (!layout) return bent && wc.disableDeviceEmulation()
  const { width, height, scale } = layout
  wc.enableDeviceEmulation({
    screenPosition: 'desktop',
    screenSize: { width, height },
    viewSize: { width, height },
    viewPosition: { x: 0, y: 0 },
    deviceScaleFactor: 0,
    scale: scale * zoom
  })
}
const zoomOf = ({ desk, afar }) => (afar ? 1 : (desk?.host.getZoomFactor() ?? 1))
/** How large a page is drawn, for whoever points at a place on it. */
const scaleOf = (tab) => (tab.bent ? tab.bent.scale * zoomOf(tab) : 1)

function wanted(tab) {
  const { desk } = tab
  if (tab.error || tab.wc.isDestroyed()) return
  if (tab.afar) return 'stage'
  // A window nobody can see draws nothing, and Aibo goes on where it can.
  if (desk?.visible === tab && !(desk.away && tab.used)) return 'shown'
  if (tab.size && desk && !desk.away) return 'canvas'
  if (tab.used) return 'stage'
}
function leave(tab) {
  const { view, wc, base, at } = tab
  tab.at = undefined
  if (!at) return
  clearTimeout(tab.timer)
  tab.timer = undefined
  if (at !== 'shown' && !wc.isDestroyed()) {
    wc.endFrameSubscription()
    wc.setBackgroundThrottling(true)
  }
  if (!base.isDestroyed()) base.contentView.removeChildView(view)
  view.setVisible(true)
  if (base !== stage || (!base.isDestroyed() && base.contentView.children.length)) return
  stage = undefined
  if (!base.isDestroyed()) base.destroy()
}
/** Puts a page where it belongs now. */
function arrange(tab) {
  const next = wanted(tab)
  if (next === tab.at) return
  leave(tab)
  if (!next) return
  const { view, wc, desk, size, spot } = tab
  tab.at = next
  if (next === 'shown') {
    tab.base = desk.win
    if (spot) {
      bend(tab, spot.layout)
      view.setBounds(spot.bounds)
    }
    return desk.win.contentView.addChildView(view)
  }
  bend(tab, tab.afar)
  wc.setBackgroundThrottling(false)
  view.setVisible(false)
  if (next === 'stage') {
    stage ??= new BaseWindow({ ...stageSize, show: false, focusable: false, skipTaskbar: true })
    tab.base = stage
    view.setBounds(tab.afar?.bounds ?? roomy)
    stage.contentView.addChildView(view)
    return pulse(tab)
  }
  // Nothing in Aibo's window can lie over a native view or make it smaller, so a page on the
  // canvas is drawn as its picture, which follows it. The page itself goes on out of sight, at
  // the size it has there, until someone clicks into it.
  tab.base = desk.win
  view.setBounds({ x: 0, y: 0, ...size })
  desk.win.contentView.addChildView(view)
  let last = 0
  let latest
  const pass = () => {
    tab.timer = undefined
    last = Date.now()
    picture(tab, latest)
  }
  // Called when something changed on the page, up to sixty times a second.
  wc.beginFrameSubscription(false, (image) => {
    latest = image
    tab.timer ??= setTimeout(pass, Math.max(0, last + 160 - Date.now()))
  })
}
/** Out of sight a page draws once a second, and answers a mouse no faster. */
function pulse(tab, on = tab.awake) {
  tab.awake = on
  if (tab.at !== 'stage' || tab.wc.isDestroyed()) return
  if (on) tab.wc.beginFrameSubscription(true, () => {})
  else tab.wc.endFrameSubscription()
}
/** The person uses it on a phone, laid out for a place of this size. Without one it comes back. */
function lend(tab, size) {
  if (!size && !tab.afar) return
  const { width, height } = size ?? {}
  // A narrow page gets twice the dots, as the screen of a phone is a fine one.
  const scale = width <= 600 ? 2 : 1
  const bounds = { x: 0, y: 0, width: width * scale, height: height * scale }
  tab.afar = size && { width, height, scale, radius: 0, bounds }
  if (tab.at === 'stage') leave(tab)
  arrange(tab)
  tab.update()
}
function hide(tab) {
  if (!tab?.desk || tab.desk.visible !== tab) return
  tab.desk.visible = undefined
  arrange(tab)
}
// A menu over the page would otherwise leave a hole. Show its last picture.
function cover(tab) {
  if (tab.desk?.visible !== tab || tab.covering) return
  const token = (tab.covering = {})
  const done = (image) => {
    if (tab.covering !== token) return
    tab.covering = undefined
    picture(tab, image)
    hide(tab)
  }
  setTimeout(done, 140)
  tab.wc.capturePage().then(done, () => done())
}
function seat(tab, desk, id) {
  tab.desk = desk
  tab.id = id
  desk.tabs.set(id, tab)
  arrange(tab)
}
/** No window shows it any more. */
function unseat(tab) {
  const { desk, id } = tab
  if (!desk) return
  tab.size = tab.spot = tab.covering = undefined
  if (desk.visible === tab) desk.visible = undefined
  desk.tabs.delete(id)
  // Leave while the window it was in is still known.
  if (tab.at !== 'stage') leave(tab)
  tab.desk = tab.id = undefined
  arrange(tab)
}
function end(tab) {
  unseat(tab)
  leave(tab)
  if (pages.get(tab.key) === tab) pages.delete(tab.key)
  if (!tab.wc.isDestroyed()) tab.wc.close({ waitForBeforeUnload: false })
}

function createPage(key, allowed) {
  const tab = { key, url: '', title: '', icon: '', error: '', loading: false }
  const view = (tab.view = newView(allowed, tab))
  const wc = (tab.wc = view.webContents)
  const history = wc.navigationHistory
  if (key && !pages.has(key)) pages.set(key, tab)
  function update() {
    if (wc.isDestroyed()) return
    tell(tab, {
      type: 'state',
      url: tab.url,
      title: tab.title,
      icon: tab.icon,
      zoom: wc.getZoomFactor(),
      loading: tab.loading,
      error: tab.error,
      afar: !!tab.afar,
      back: history.canGoBack(),
      forward: history.canGoForward()
    })
  }
  function fail(error) {
    tab.error = error
    tab.loading = false
    if (tab.desk?.visible === tab) tab.desk.visible = undefined
    arrange(tab)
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
    if (!tab.url || new URL(tab.url).origin !== new URL(url).origin) tab.icon = ''
    tab.title = ''
    tab.url = url
    tab.error = ''
    tab.loading = true
    arrange(tab)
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
  wc.on('page-title-updated', (_event, title) => {
    tab.title = title.slice(0, 200)
    if (!tab.loading) update()
  })
  wc.on('page-favicon-updated', (_event, icons) => {
    const url = icons.find((v) => /^https?:/.test(v) && allowed(v, true))
    const page = tab.url
    if (!url) return
    wc.session
      .fetch(url, { signal: AbortSignal.timeout(6000) })
      .then(async (res) => {
        const type = (res.headers.get('content-type') ?? '').split(';')[0]
        const bytes = Buffer.from(await res.arrayBuffer())
        if (!res.ok || !/^image\/[a-z.+-]+$/.test(type) || !bytes.length || bytes.length > 48 * 1024)
          return
        if (!URL.canParse(tab.url) || new URL(tab.url).origin !== new URL(page).origin) return
        tab.icon = 'data:' + type + ';base64,' + bytes.toString('base64')
        if (!tab.loading) update()
      })
      .catch(() => {})
  })
  wc.on('found-in-page', (_event, result) =>
    tell(tab, { type: 'found', at: result.activeMatchOrdinal, of: result.matches })
  )
  wc.on('did-navigate', (_event, url) => {
    // A new page starts out unbent.
    if (tab.bent && (tab.at === 'shown' || tab.afar)) bend(tab, tab.bent)
    commit(url)
  })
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
    const { desk, id, url } = tab
    end(tab)
    desk?.send(id, { type: 'state', url, error: 'load', loading: false, back: false, forward: false })
  })
  wc.on('before-input-event', (event, input) => {
    if (tab.at !== 'shown' || input.type !== 'keyDown' || input.isComposing) return
    if (tab.guest?.gives(input)) return
    const key = input.key.toLowerCase()
    const mod = input.control || input.meta
    if (
      !(mod && !input.alt && /^(l|r|t|w|tab|k|n|f|=|\+|-|[0-9])$/.test(key)) &&
      !(input.alt && !mod && /^(arrowleft|arrowright)$/.test(key)) &&
      // The way out of a page on the canvas. Escape alone belongs to the page.
      !(tab.bent && input.shift && key === 'escape') &&
      key !== 'f5' &&
      key !== 'f12'
    )
      return
    event.preventDefault()
    if (input.isAutoRepeat) return
    if (['l', 't', 'w', 'tab', 'k', 'n', 'f', 'escape'].includes(key) || /^[1-9]$/.test(key))
      tab.desk.host.focus()
    tell(tab, {
      type: 'key',
      key: input.key,
      ctrlKey: input.control,
      metaKey: input.meta,
      shiftKey: input.shift,
      altKey: input.alt
    })
  })
  tab.update = update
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

/** The page of a tab, whether a window shows it or not. */
const pageOf = (key) => pages.get(key)

function installWeb(win, origin) {
  const host = win.webContents
  const allowed = networkPolicy(origin)
  const tabs = new Map()
  const desk = {
    win,
    host,
    tabs,
    visible: undefined,
    // A window nobody can see needs no pictures.
    away: false,
    send(id, message) {
      if (trusted()) host.send(channel, id, message)
    }
  }
  function watch(away) {
    desk.away = away
    for (const tab of tabs.values()) arrange(tab)
  }
  win.on('minimize', () => watch(true))
  win.on('restore', () => watch(false))

  /** Its tab is gone here. Aibo may still be at it. */
  function close(tab) {
    unseat(tab)
    if (!tab.used) end(tab)
  }
  function clear() {
    for (const tab of [...tabs.values()]) close(tab)
  }
  function trusted() {
    return !host.isDestroyed() && desktop(host.getURL(), origin)
  }

  host.ipc.on(channel, (event, id, action, value, key) => {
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
      if (!allowed(value) || (!tab && tabs.size >= 128)) return desk.send(id, { type: 'rejected' })
      if (tab) return tab.navigate(new URL(value).href)
      const name = typeof key === 'string' && key.length <= 400 ? key : undefined
      const running = name && pages.get(name)
      if (running && !running.desk) {
        // Aibo opened it, or went on with it after its window had closed.
        seat(running, desk, id)
        return running.error ? running.navigate(running.url) : running.update()
      }
      const made = createPage(name, allowed)
      seat(made, desk, id)
      made.navigate(new URL(value).href)
      return
    }
    if (!tab) return
    const { view, wc } = tab
    const history = wc.navigationHistory
    switch (action) {
      case 'close':
        return close(tab)
      case 'fetch':
        return tab.guest?.fetched()
      case 'show':
        // On the canvas, at this size. Without one it is not on the canvas any more.
        tab.size = area(value)
        if (tab.at === 'canvas') leave(tab)
        return arrange(tab)
      case 'place': {
        const bounds = fit(win, value)
        tab.covering = undefined
        if (!bounds || tab.error) return hide(tab)
        tab.spot = { bounds, layout: layoutOf(value.page) }
        if (tab.at === 'shown') {
          bend(tab, tab.spot.layout)
          return view.setBounds(bounds)
        }
        const before = desk.visible
        desk.visible = tab
        arrange(tab)
        if (before !== tab) arrange(before ?? tab)
        return
      }
      case 'cover':
        return cover(tab)
      case 'find':
        if (!value || typeof value.query !== 'string' || !value.query)
          return wc.stopFindInPage('clearSelection')
        tab.finding = value.query === tab.query
        tab.query = value.query.slice(0, 500)
        wc.findInPage(tab.query, { forward: value.back !== true, findNext: !tab.finding })
        return
      case 'zoomIn':
      case 'zoomOut':
      case 'zoomReset': {
        const steps = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]
        const now = wc.getZoomFactor()
        const next =
          action === 'zoomReset'
            ? 1
            : action === 'zoomIn'
              ? steps.find((v) => v > now + 0.01)
              : steps.findLast((v) => v < now - 0.01)
        if (next) wc.setZoomFactor(next)
        return tab.update()
      }
      case 'inspect':
        return wc.isDevToolsOpened() ? wc.closeDevTools() : wc.openDevTools({ mode: 'detach' })
      case 'print':
        return wc.print({}, () => {})
      case 'external':
        // Only the page's own address, on the owner's click in Aibo's window.
        if (allowed(tab.url)) void shell.openExternal(tab.url).catch(() => {})
        return
      case 'focus':
        if (tab.at === 'shown') wc.focus()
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
module.exports = {
  onTyped: (listener) => (typed = listener),
  installWeb,
  networkPolicy,
  browser,
  createPage,
  pageOf,
  scaleOf,
  arrange,
  lend,
  pulse,
  end
}
