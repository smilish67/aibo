// Aibo's hand on a web page. It reads the page and uses it the way a person does, through the
// browser itself: real clicks and real keys. That also works on a page nobody is looking at.
const { drawing } = require('./hand-drawing.cjs')
const { outline, changes, secret, cut } = require('./outline.cjs')

const world = 1717
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const trouble = (code, detail) => Object.assign(Error(code), { code, detail })
async function within(job, ms, code) {
  let timer
  const late = new Promise((_, reject) => (timer = setTimeout(() => reject(trouble(code)), ms)))
  try {
    return await Promise.race([job, late])
  } finally {
    clearTimeout(timer)
  }
}

// --- Asked of an element, in a world of its own the page cannot see into -----------------------
/** A point where a click really lands on it, or what lies over it. */
function place(centre, expected) {
  if (!this.isConnected) return { gone: true }
  if (
    expected !== undefined &&
    expected !== (this.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
  )
    return { changed: true }
  if (centre) this.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
  const boxes = [...this.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
  if (!boxes.length) return { hidden: true }
  const labels = [...(this.labels ?? [])]
  // From the page down to the part of it that holds this element, which may be closed to others.
  const roots = []
  for (let root = this.getRootNode(); root; root = root.host?.getRootNode()) roots.unshift(root)
  const hits = (x, y) => {
    for (const [n, root] of roots.entries()) {
      const hit = root.elementFromPoint(x, y)
      const way = roots[n + 1]?.host
      if (way && hit === way) continue
      for (let e = hit; e; e = e.parentNode ?? e.host) if (e === this || labels.includes(e)) return
      return hit
    }
  }
  let over
  for (const r of boxes)
    for (const [fx, fy] of [
      [0.5, 0.5],
      [0.25, 0.5],
      [0.75, 0.5],
      [0.5, 0.2],
      [0.5, 0.8],
      [0.08, 0.5],
      [0.92, 0.5]
    ]) {
      const x = r.left + r.width * fx
      const y = r.top + r.height * fy
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
      const hit = hits(x, y)
      if (!hit)
        return {
          x: x - boxes[0].left,
          y: y - boxes[0].top,
          width: boxes[0].width,
          height: boxes[0].height
        }
      over ??= hit
    }
  // Drawn by its label or by nothing at all, as many checkboxes are.
  const label = labels.find((l) => l.getClientRects().length)
  if (!over) return label ? { label: true } : { outside: true }
  const box = over.closest('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]') ?? over
  return { over: (box.innerText || box.getAttribute('aria-label') || box.tagName).slice(0, 120) }
}
function facts() {
  const form = this.form ?? this.closest?.('form')
  const field = this.matches?.('input,textarea,select') ? this : undefined
  const link = this.closest?.('a[href]')
  const button = this.closest?.('button,input[type=submit],input[type=image],[role=button]')
  const submits =
    !!form && !!button && (button.type === 'submit' || button.type === 'image') && !button.disabled
  const main = form?.querySelector('button[type=submit],button:not([type]),input[type=submit]')
  // A small window that only asks something, and does not hold a conversation or a form of its own.
  let box = this
  while (box && !box.matches?.('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]'))
    box = box.parentNode ?? box.host
  const asks = box ? (box.innerText ?? '').replace(/\s+/g, ' ').trim() : ''
  const holds = box?.querySelector('textarea,[contenteditable]:not([contenteditable=false])')
  return {
    question: asks && asks.length <= 300 && !holds ? asks : undefined,
    tag: this.tagName,
    says: (this.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 160),
    first: (this.innerText ?? '').trim().split('\n')[0].trim().slice(0, 80),
    type: field?.type,
    autocomplete: this.getAttribute?.('autocomplete') ?? undefined,
    name: this.getAttribute?.('name') ?? undefined,
    id: this.id || undefined,
    label: (
      this.labels?.[0]?.innerText ??
      this.getAttribute?.('aria-label') ??
      this.getAttribute?.('placeholder') ??
      ''
    ).slice(0, 200),
    rich: !!this.isContentEditable,
    many: this.tagName === 'TEXTAREA' || !!this.isContentEditable,
    link: link?.href,
    submits,
    ...(form
      ? {
          form: {
            sends: form.method.toLowerCase() === 'post',
            search: form.getAttribute('role') === 'search' || !!form.querySelector('input[type=search]'),
            password: !!form.querySelector('input[type=password]'),
            card: !!form.querySelector('[autocomplete^=cc-]'),
            button: (main?.innerText || main?.value || '').trim().slice(0, 100) || undefined
          }
        }
      : {})
  }
}

// --- Keys ------------------------------------------------------------------------------------
const named = {
  enter: ['Enter', 13, '\r'],
  tab: ['Tab', 9],
  escape: ['Escape', 27],
  backspace: ['Backspace', 8],
  delete: ['Delete', 46],
  space: [' ', 32, ' '],
  arrowleft: ['ArrowLeft', 37],
  arrowup: ['ArrowUp', 38],
  arrowright: ['ArrowRight', 39],
  arrowdown: ['ArrowDown', 40],
  home: ['Home', 36],
  end: ['End', 35],
  pageup: ['PageUp', 33],
  pagedown: ['PageDown', 34],
  insert: ['Insert', 45]
}
for (let n = 1; n <= 12; n++) named['f' + n] = ['F' + n, 111 + n]
const aliases = { esc: 'escape', return: 'enter', del: 'delete', left: 'arrowleft', up: 'arrowup' }
Object.assign(aliases, { right: 'arrowright', down: 'arrowdown', ' ': 'space' })
const held = { alt: 1, control: 2, ctrl: 2, meta: 4, command: 4, cmd: 4, win: 4, shift: 8 }
/** "Control+Shift+K" as the browser wants it. */
function parseKey(text) {
  const parts = text === '+' ? ['+'] : text.split('+').map((part) => part.trim())
  const last = (parts.pop() || '+').toLowerCase()
  let modifiers = 0
  for (const part of parts) {
    const bit = held[part.toLowerCase()]
    if (!bit) return
    modifiers |= bit
  }
  const known = named[aliases[last] ?? last]
  if (known) {
    const [key, code, words] = known
    return {
      key,
      code: key === ' ' ? 'Space' : key,
      windowsVirtualKeyCode: code,
      modifiers,
      ...(words && !(modifiers & 7) ? { text: words } : {})
    }
  }
  if (Array.from(last).length !== 1) return
  const key = modifiers & 8 ? last.toUpperCase() : last
  const letter = /^[a-z]$/.test(last)
  const digit = /^\d$/.test(last)
  return {
    key,
    code: letter ? 'Key' + last.toUpperCase() : digit ? 'Digit' + last : '',
    windowsVirtualKeyCode: letter || digit ? last.toUpperCase().charCodeAt(0) : 0,
    modifiers,
    ...(modifiers & 7 ? {} : { text: key })
  }
}

/**
 * One hand for one page. `name` is whose it is, `scale` how large the page is drawn, `navigate` opens an address,
 * `watched` tells whether someone sees it, `awake` keeps a page out of sight at full speed, and
 * `told` hears that the person took over.
 */
function handOn(
  wc,
  {
    name = () => '',
    scale = () => 1,
    navigate,
    watched = () => false,
    awake = () => {},
    told = () => {}
  }
) {
  const bug = wc.debugger
  let on = false
  let usual = []
  /** Frames that run in a process of their own, by the session that leads to each. */
  const frames = new Map()
  const contexts = new Map()
  const numbers = new Map()
  const things = new Map()
  let last = 0
  let shown = { url: '', lines: undefined }
  const requests = new Set()
  let moving = false
  /** The page has a question of its own open, and stands still until it is answered. */
  let question
  let asked = () => {}
  let chooser
  let pointer
  /** The person has the page now. From afar they see its picture, and touch it through here. */
  let theirs = false
  let afar = false
  let acting = 0
  /** Input on its way from this hand. Everything else comes from the person. */
  const mine = []
  const events = []
  /** Files on their way that a step has set off. */
  const coming = new Set()

  const send = (method, params = {}, sid = '') =>
    within(bug.sendCommand(method, params, sid || undefined), 15000, 'stuck')

  // --- Taking it and letting go ---------------------------------------------------------------
  function byHand() {
    if (theirs || !on) return
    theirs = true
    void release().catch(() => {})
    told('taken')
  }
  const known = (what) => {
    const at = mine.indexOf(what)
    if (at >= 0) mine.splice(at, 1)
    return at >= 0
  }
  function onMouse(event, mouse) {
    if (known(mouse.type) || theirs) return
    // Moving over it is only looking, but would close the menu that is being used.
    if (mouse.type === 'mouseMove') {
      if (acting) event.preventDefault()
    } else if (mouse.type === 'mouseDown') byHand()
  }
  function onKey(_event, input) {
    if (known(input.type + input.key)) return
    if (input.type === 'keyDown' && !['Control', 'Shift', 'Alt', 'Meta'].includes(input.key)) byHand()
  }
  /** Gives input to the page and knows it again when it passes by. */
  async function give(what, method, params) {
    if (what) mine.push(what)
    try {
      await send(method, params)
    } finally {
      if (what) known(what)
    }
  }
  function onDialog(info, reply) {
    if (theirs && !afar) return usual.forEach((listener) => listener.call(wc, info, reply))
    const text = String(info.messageText ?? '').slice(0, 600)
    if (info.dialogType === 'alert' && !theirs) {
      events.push('The page showed a message: ' + JSON.stringify(text))
      return reply(true, '')
    }
    question = {
      kind: info.dialogType,
      text,
      reply(yes, words = '') {
        question = undefined
        reply(yes, words)
      }
    }
    asked()
  }
  function onMessage(_event, method, params, sid = '') {
    if (method === 'Target.attachedToTarget') {
      const { sessionId, targetInfo } = params
      if (targetInfo.type !== 'iframe') return
      frames.set(sessionId, { parent: sid, id: targetInfo.targetId })
      void deeper(sessionId).catch(() => {})
    } else if (method === 'Target.detachedFromTarget') frames.delete(params.sessionId)
    else if (method === 'Network.requestWillBeSent') {
      if (['XHR', 'Fetch', 'Script'].includes(params.type) && !sid) requests.add(params.requestId)
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed')
      requests.delete(params.requestId)
    else if (method === 'Page.fileChooserOpened') chooser = { node: params.backendNodeId, sid }
  }
  const deeper = (sid) =>
    send(
      'Target.setAutoAttach',
      {
        autoAttach: true,
        waitForDebuggerOnStart: false,
        flatten: true,
        filter: [{ type: 'iframe' }, { exclude: true }]
      },
      sid
    )
  function onStart({ isMainFrame, isSameDocument }) {
    if (!isMainFrame || isSameDocument) return
    moving = true
    requests.clear()
    contexts.clear()
    pointer = undefined
  }
  const onReady = () => {
    moving = false
    if (!theirs) void draw({ on: true, name: name(), at: pointer }).catch(() => {})
  }
  const onFail = (_event, code, _text, _url, main) => {
    if (main && code !== -3) moving = false
  }
  /** Enough to read it. Nothing changes for whoever uses it. */
  async function reach() {
    if (wc.isDestroyed()) throw trouble('closed')
    if (bug.isAttached()) return
    // Before its first page there is nothing the browser could hold on to.
    if (!wc.getURL()) await wc.loadURL('about:blank')
    bug.attach('1.3')
    frames.clear()
    bug.on('message', onMessage)
    await deeper('')
  }
  async function hold() {
    if (theirs) throw trouble('taken')
    await take()
  }
  async function take() {
    await reach()
    if (on) return
    on = true
    wc.on('before-mouse-event', onMouse)
    wc.on('before-input-event', onKey)
    wc.on('did-start-navigation', onStart)
    wc.on('dom-ready', onReady)
    wc.on('did-fail-load', onFail)
    // The page may ask something. While Aibo is at it, that is not for a window over the desktop.
    usual = wc.listeners('-run-dialog')
    wc.removeAllListeners('-run-dialog')
    wc.on('-run-dialog', onDialog)
    await Promise.all([
      send('Emulation.setFocusEmulationEnabled', { enabled: true }),
      send('Page.enable'),
      send('Page.setInterceptFileChooserDialog', { enabled: true }),
      send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 })
    ])
  }
  /** The page is the person's again, with nothing left on it. */
  async function release() {
    question?.reply(false)
    if (on) {
      on = false
      wc.off('before-mouse-event', onMouse)
      wc.off('before-input-event', onKey)
      wc.off('did-start-navigation', onStart)
      wc.off('dom-ready', onReady)
      wc.off('did-fail-load', onFail)
      wc.off('-run-dialog', onDialog)
      for (const listener of usual) wc.on('-run-dialog', listener)
    }
    clearTimeout(glance)
    bug.off('message', onMessage)
    if (wc.isDestroyed()) return
    if (!moving) await run('globalThis.aiboHand?.remove()').catch(() => {})
    moving = false
    if (!on && !wc.isDestroyed() && bug.isAttached()) bug.detach()
  }

  // --- Used by the person from somewhere else -----------------------------------------------------
  /** What has the keyboard, for whoever writes into it from there. */
  const field = `(() => {
    let now = document.activeElement
    while (now?.shadowRoot?.activeElement) now = now.shadowRoot.activeElement
    if (!now || now === document.body) return
    if (now.tagName === 'IFRAME') return { kind: 'text', label: '', value: '', adds: true }
    const rich = now.isContentEditable
    if (!rich && !now.matches('input,textarea')) return
    const type = rich || now.tagName === 'TEXTAREA' ? 'text' : now.type
    if (/^(button|submit|reset|checkbox|radio|file|image|range|color|hidden)$/.test(type)) return
    const label = now.labels?.[0]?.innerText || now.getAttribute('aria-label') || now.placeholder || ''
    return {
      kind: /^(password|email|tel|url|number|date|time|month|week|datetime-local)$/.test(type) ? type : 'text',
      many: rich || now.tagName === 'TEXTAREA',
      // What is written there would lose its form, or its end, if it were written anew.
      adds: rich || now.value.length > 4000,
      label: label.replace(/\\s+/g, ' ').trim().slice(0, 60),
      value: rich || type === 'password' ? '' : now.value.slice(0, 4000)
    }
  })()`
  const options = function () {
    const list = this.closest?.('select')
    if (!list || list.disabled) return
    return {
      label: (list.labels?.[0]?.innerText || list.getAttribute('aria-label') || '').trim().slice(0, 60),
      value: list.selectedOptions[0]?.label ?? '',
      options: [...list.options]
        .filter((o) => !o.disabled)
        .slice(0, 400)
        .map((o) => o.label)
    }
  }
  /** The list that was touched last. Its own menu would open on the desktop of the PC. */
  let list
  async function touch(step) {
    if (!afar) throw trouble('not_yours')
    let picked
    awake(true)
    try {
      if (question && step.do !== 'answer') return { question: asks() }
      if (step.do === 'answer') {
        question?.reply(step.yes, step.words)
        await wait(30)
      } else if (step.do === 'tap') {
        const { point, thing } = await under(step)
        picked = thing && (await ask(thing, options).catch(() => undefined))
        list = picked && thing
        if (!picked) {
          const how = { button: 'left', clickCount: 1 }
          await mouse('mouseMoved', point)
          await perhaps(mouse('mousePressed', point, { ...how, buttons: 1 }))
          if (!question) await perhaps(mouse('mouseReleased', point, { ...how, buttons: 0 }))
        }
      } else if (step.do === 'scroll') {
        const { point, wide } = await under(step)
        const far = (n) => (n / 1000) * wide * scale()
        await mouse('mouseWheel', point, { deltaX: far(step.dx), deltaY: far(step.dy) })
        return {}
      } else if (step.do === 'choose') {
        if (!list) throw trouble('gone')
        await pick(list, step.text)
      } else if (step.do === 'key') await key(step.key)
      else if (step.do === 'back') {
        if (!wc.navigationHistory.canGoBack()) return {}
        wc.navigationHistory.goBack()
        await wait(80)
      } else if (step.do === 'type') {
        const known = await run(field).catch(() => undefined)
        if (/^(date|time|month|week|datetime-local)$/.test(known?.kind ?? ''))
          await run(`(() => {
            const el = document.activeElement
            el.value = ${JSON.stringify(step.text)}
            for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }))
          })()`)
        else {
          if (!step.add) await key('Control+a')
          if (step.text) await send('Input.insertText', { text: step.text })
          else if (!step.add) await key('Backspace')
        }
      }
      calmAt = 0
      await wait(60)
      await calm(2500)
      if (question) return { question: asks() }
      return picked
        ? { field: { kind: 'choice', ...picked } }
        : { field: moving ? undefined : await run(field).catch(() => undefined) }
    } finally {
      if (!acting) awake(false)
    }
  }
  /** Long enough to see what a touch has done. */
  async function calm(most) {
    const until = Date.now() + most
    while (Date.now() < until && !question && !wc.isDestroyed()) {
      if (!moving && (await run(watching).catch(() => 0)) > 120) return
      await wait(40)
    }
  }
  const asks = () => question && { kind: question.kind, text: question.text }

  const run = (code) => within(wc.executeJavaScriptInIsolatedWorld(world, [{ code }]), 4000, 'stuck')
  async function draw(what) {
    if (moving || question || wc.isDestroyed()) return
    await run(`(${drawing})(); aiboHand.draw(${JSON.stringify(what)})`)
  }

  // --- Reading --------------------------------------------------------------------------------
  function number(key, about) {
    let n = numbers.get(key)
    if (!n) numbers.set(key, (n = ++last))
    const [sid, frame, node] = key.split('|')
    things.set(n, { n, sid, frame, node: Number(node), ...about })
    return n
  }
  async function gather() {
    const inner = new Map()
    const all = []
    const view = (await send('Page.getLayoutMetrics')).cssLayoutViewport
    const most = view.clientWidth * view.clientHeight * 0.4
    async function session(sid) {
      const [{ frameTree }, shot] = await Promise.all([
        send('Page.getFrameTree', {}, sid),
        send('DOMSnapshot.captureSnapshot', { computedStyles: ['cursor', 'display'] }, sid)
      ])
      const { documents, strings } = shot
      const list = []
      const flat = ({ frame, childFrames = [] }) => {
        list.push(frame)
        childFrames.forEach(flat)
      }
      flat(frameTree)
      const made = new Map()
      await Promise.all(
        list.map(async ({ id, url }) => {
          const { nodes } = await send('Accessibility.getFullAXTree', { frameId: id }, sid)
          const doc = documents.find((d) => strings[d.frameId] === id)
          if (!nodes.length || !doc) return
          const byId = new Map(nodes.map((n) => [n.nodeId, n]))
          const frame = {
            sid,
            id,
            url,
            nodes: byId,
            root: nodes.find((n) => !n.parentId) ?? nodes[0],
            dom: elements(doc, strings, most),
            key: (node) => sid + '|' + id + '|' + node,
            inner: (node) => inner.get(sid + '|' + node)
          }
          made.set(id, frame)
          all.push(frame)
        })
      )
      // Which element holds which frame of the same process.
      for (const { nodes } of documents) {
        const { index = [], value = [] } = nodes.contentDocumentIndex ?? {}
        index.forEach((at, i) => {
          const frame = made.get(strings[documents[value[i]]?.frameId])
          if (frame) inner.set(sid + '|' + nodes.backendNodeId[at], frame)
        })
      }
      const top = made.get(frameTree.frame.id)
      const from = frames.get(sid)
      if (from && top) {
        const owner = await send('DOM.getFrameOwner', { frameId: from.id }, from.parent)
        inner.set(from.parent + '|' + owner.backendNodeId, top)
        from.owner = owner.backendNodeId
      }
      return top
    }
    const [top] = await Promise.all([
      session(''),
      ...[...frames.keys()].map((sid) => session(sid).catch(() => undefined))
    ])
    return top
  }
  async function read() {
    for (let tries = 0; ; tries++)
      try {
        if (question) return { lines: [], url: wc.getURL(), title: wc.getTitle() }
        const top = await gather()
        if (!top) throw trouble('empty')
        // Numbers of things that are gone stay unused.
        things.clear()
        const lines = outline(top, number)
        const { cssLayoutViewport: v, cssContentSize: size } = await send('Page.getLayoutMetrics')
        return {
          lines,
          url: wc.getURL(),
          title: wc.getTitle(),
          view: {
            from: Math.round(v.pageY),
            to: Math.round(v.pageY + v.clientHeight),
            of: Math.round(size.height)
          }
        }
      } catch (error) {
        // It was on its way to another page.
        if (tries >= 3 || error.code === 'closed') throw error
        await settle()
      }
  }

  // --- Waiting until the page has done what it does ---------------------------------------------
  const watching = `(() => {
    if (!globalThis.aiboStill) {
      const still = (globalThis.aiboStill = { at: performance.now() })
      new MutationObserver((all) => {
        if (all.some((m) => m.target !== globalThis.aiboHand?.host && m.target !== document.documentElement))
          still.at = performance.now()
      }).observe(document, { subtree: true, childList: true, characterData: true })
    }
    return document.readyState === 'loading' ? 0 : performance.now() - aiboStill.at
  })()`
  let calmAt = 0
  let glance
  async function settle(most = 9000) {
    if (!moving && Date.now() - calmAt < 250) return
    const start = Date.now()
    let calm = 0
    while (Date.now() - start < most) {
      if (question || theirs || wc.isDestroyed()) return
      if (moving) {
        calm = 0
        await wait(60)
        continue
      }
      const quiet = await run(watching).catch(() => 0)
      const since = Date.now() - start
      // A page that never rests, such as one with a clock, is as good as calm after a moment.
      const rested = quiet > 160 || since > 1300
      const loading = requests.size > 0 && since < 4500
      if (rested && !loading && quiet > 0) {
        if (++calm >= 2) return void (calmAt = Date.now())
      } else calm = 0
      await wait(40)
    }
  }

  // --- Acting -----------------------------------------------------------------------------------
  async function context({ sid, frame }) {
    const key = sid + '|' + frame
    let id = contexts.get(key)
    if (!id) {
      const made = await send(
        'Page.createIsolatedWorld',
        { frameId: frame, worldName: 'aibo-hand' },
        sid
      )
      contexts.set(key, (id = made.executionContextId))
    }
    return id
  }
  async function ask(thing, fn, ...args) {
    for (let again = false; ; again = true)
      try {
        const executionContextId = await context(thing)
        const { object } = await send(
          'DOM.resolveNode',
          { backendNodeId: thing.node, executionContextId },
          thing.sid
        )
        const { result, exceptionDetails } = await send(
          'Runtime.callFunctionOn',
          {
            objectId: object.objectId,
            functionDeclaration: String(fn),
            arguments: args.map((value) => (value === undefined ? {} : { value })),
            returnByValue: true
          },
          thing.sid
        )
        if (exceptionDetails) throw trouble('failed')
        return result.value
      } catch (error) {
        if (again || error.code) throw error.code ? error : trouble('gone')
        contexts.delete(thing.sid + '|' + thing.frame)
      }
  }
  /** Where the frame of a session lies in the whole page. */
  async function offset(sid) {
    if (!sid) return { x: 0, y: 0 }
    const { parent, owner } = frames.get(sid) ?? {}
    if (!owner) throw trouble('gone')
    const [outer, { model }] = await Promise.all([
      offset(parent),
      send('DOM.getBoxModel', { backendNodeId: owner }, parent)
    ])
    return { x: outer.x + model.content[0], y: outer.y + model.content[1] }
  }
  /** Bring it into view and find where to press. */
  async function aim(thing, expected) {
    const { sid, node: backendNodeId } = thing
    if (sid) {
      const { parent, owner } = frames.get(sid) ?? {}
      if (owner) await send('DOM.scrollIntoViewIfNeeded', { backendNodeId: owner }, parent)
    }
    await send('DOM.scrollIntoViewIfNeeded', { backendNodeId }, sid).catch(() => {})
    let before
    let centre = false
    for (let n = 0; n < 16; n++) {
      const at = await ask(thing, place, centre, expected)
      centre = false
      if (at.gone) throw trouble('gone')
      if (at.changed) throw trouble('changed')
      if (at.hidden || at.label) return { hidden: true }
      const now = JSON.stringify(at)
      if (now !== before) {
        // Still on its way, such as a menu that slides open.
        before = now
        await wait(20)
        continue
      }
      if (at.over !== undefined || at.outside) {
        if (n < 5) {
          centre = true
          before = undefined
          await wait(80)
          continue
        }
        if (at.outside) return { hidden: true }
        throw trouble('covered', at.over)
      }
      const [{ quads }, from] = await Promise.all([
        send('DOM.getContentQuads', { backendNodeId }, sid),
        offset(sid)
      ])
      const [q] = quads
      if (!q) return { hidden: true }
      const x = Math.min(q[0], q[2], q[4], q[6]) + from.x
      const y = Math.min(q[1], q[3], q[5], q[7]) + from.y
      return {
        x: x + at.x,
        y: y + at.y,
        box: { x, y, width: at.width, height: at.height }
      }
    }
    throw trouble('moving')
  }
  const comesAs = { mouseMoved: 'mouseMove', mousePressed: 'mouseDown', mouseReleased: 'mouseUp' }
  function mouse(type, at, more = {}) {
    const k = scale()
    const event = { type, x: at.x * k, y: at.y * k, ...more }
    return give(comesAs[type], 'Input.dispatchMouseEvent', event)
  }
  /** Something the page may answer with a question, which would hold everything up. */
  async function perhaps(job) {
    const waiting = new Promise((resolve) => (asked = resolve))
    job.catch(() => {})
    await Promise.race([job, waiting])
    asked = () => {}
  }
  async function goTo(at, ring) {
    const slow = watched() ? (pointer ? 260 : 0) : 0
    pointer = { x: Math.round(at.x), y: Math.round(at.y) }
    await draw({ on: true, name: name(), at: pointer, slow, ring })
    if (slow) await wait(slow + 30)
    if (theirs) throw trouble('taken')
    await mouse('mouseMoved', at)
  }
  async function click(at, { count = 1, button = 'left' } = {}) {
    await goTo(at)
    await draw({ at: pointer, down: true, wave: true })
    const buttons = button === 'right' ? 2 : 1
    for (let n = 1; n <= count; n++) {
      await perhaps(mouse('mousePressed', at, { button, buttons, clickCount: n }))
      if (question) return
      await perhaps(mouse('mouseReleased', at, { button, buttons: 0, clickCount: n }))
      if (question) return
    }
    void draw({ at: pointer, down: false }).catch(() => {})
  }
  async function press(thing, how) {
    const at = await aim(thing, how?.expect)
    if (!at.hidden) return click(at, how)
    // Nothing of it is on screen, although the page says it can be pressed.
    await perhaps(ask(thing, function () { this.click() })) // prettier-ignore
  }
  async function key(text) {
    const what = parseKey(text)
    if (!what) throw trouble('unknown_key')
    const { text: _, ...up } = what
    const type = what.text ? 'keyDown' : 'rawKeyDown'
    await perhaps(give('keyDown' + what.key, 'Input.dispatchKeyEvent', { type, ...what }))
    if (question) return
    await perhaps(give('keyUp' + what.key, 'Input.dispatchKeyEvent', { type: 'keyUp', ...up }))
  }
  /** `own` is a page the person builds themself, where nothing is a secret. */
  async function write(thing, text, { add = false, own = false } = {}) {
    const about = await ask(thing, facts)
    if (secret(about) && !own) throw trouble('secret')
    // Fields with a picker of their own take a value, not letters.
    if (/^(date|datetime-local|month|week|time|color|range)$/.test(about.type ?? '')) {
      const at = await aim(thing)
      if (!at.hidden) await goTo(at, at.box)
      const taken = await ask(
        thing,
        function (value) {
          this.focus()
          this.value = value
          for (const type of ['input', 'change']) this.dispatchEvent(new Event(type, { bubbles: true }))
          return this.value === value
        },
        text
      )
      if (!taken) throw trouble('wrong_value')
      return
    }
    await press(thing)
    if (question) return
    const at = await aim(thing).catch(() => undefined)
    if (at?.box) await draw({ at: pointer, ring: at.box })
    // Pressing it may have led to a field elsewhere, such as the box a search button opens.
    const writable = await ask(thing, function () {
      let now = this.getRootNode().activeElement
      while (now?.shadowRoot?.activeElement) now = now.shadowRoot.activeElement
      if (now === this || this.contains(now) || now?.contains(this)) return true
      if (this.matches('input,textarea') || this.isContentEditable) {
        this.focus()
        return true
      }
      return !!now && (now.matches('input,textarea') || now.isContentEditable)
    })
    if (!writable) throw trouble('not_a_field')
    if (!add) {
      await key('Control+a')
      if (!text) await key('Backspace')
    } else await key('Control+End')
    const lines = about.rich ? text.split('\n') : [text]
    for (const [n, line] of lines.entries()) {
      // In a message box Enter alone would send it.
      if (n) await key('Shift+Enter')
      const letters = Array.from(line)
      // Fast enough not to be in the way, slow enough to be seen.
      const size = watched() ? Math.max(1, Math.ceil(letters.length / 40)) : letters.length
      for (let from = 0; from < letters.length; from += size) {
        if (theirs) throw trouble('taken')
        await send('Input.insertText', { text: letters.slice(from, from + size).join('') })
        if (from + size < letters.length) await wait(16)
      }
    }
  }
  const plain = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase()
  async function pick(thing, option) {
    const found = await ask(
      thing,
      function (wanted) {
        const list = this.closest('select')
        const plain = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase()
        const all = [...list.options].filter((o) => !o.disabled)
        const one =
          all.find((o) => plain(o.label) === wanted || plain(o.value) === wanted) ??
          all.find((o) => plain(o.label).includes(wanted))
        if (!one) return
        list.focus()
        if (list.multiple) one.selected = true
        else list.value = one.value
        for (const type of ['input', 'change']) list.dispatchEvent(new Event(type, { bubbles: true }))
        return one.label
      },
      plain(option)
    )
    if (found === undefined) throw trouble('no_option')
  }
  /** Choose by its words, in a list of the browser or in one the page draws itself. */
  async function choose(thing, option) {
    const about = await ask(thing, facts)
    if (about.tag === 'SELECT') {
      const at = await aim(thing)
      if (!at.hidden) await goTo(at, at.box)
      return pick(thing, option)
    }
    await press(thing)
    await settle(3000)
    if (question) return
    await read()
    const all = [...things.values()].filter((t) => t.n !== thing.n && t.name)
    const listed = all.filter((t) => ['option', 'menuitem', 'treeitem', 'radio'].includes(t.kind))
    const match = (list) =>
      list.find((t) => plain(t.name) === plain(option)) ??
      list.find((t) => plain(t.name).includes(plain(option)))
    const one = match(listed) ?? match(all.filter((t) => t.kind === 'area' || t.kind === 'button'))
    if (!one) throw trouble('no_option')
    await press(one)
  }
  async function drag(from, to) {
    const a = await aim(from)
    if (a.hidden) throw trouble('hidden')
    let taken
    const heard = (_event, method, params) => {
      if (method === 'Input.dragIntercepted') taken = params.data
    }
    bug.on('message', heard)
    await send('Input.setInterceptDrags', { enabled: true })
    try {
      await goTo(a)
      await mouse('mousePressed', a, { button: 'left', buttons: 1, clickCount: 1 })
      const b = await aim(to)
      if (b.hidden) throw trouble('hidden')
      pointer = { x: Math.round(b.x), y: Math.round(b.y) }
      void draw({ at: pointer, down: true, slow: 300 }).catch(() => {})
      for (let n = 1; n <= 8; n++) {
        const at = { x: a.x + ((b.x - a.x) * n) / 8, y: a.y + ((b.y - a.y) * n) / 8 }
        if (taken) await carry('dragOver', at, taken)
        else {
          await mouse('mouseMoved', at, { button: 'left', buttons: 1 })
          if (n === 1) await wait(60)
          if (taken) await carry('dragEnter', at, taken)
        }
        await wait(20)
      }
      if (taken) await carry('drop', b, taken)
      await perhaps(mouse('mouseReleased', b, { button: 'left', buttons: 0, clickCount: 1 }))
    } finally {
      bug.off('message', heard)
      await send('Input.setInterceptDrags', { enabled: false }).catch(() => {})
      void draw({ at: pointer, down: false }).catch(() => {})
    }
  }
  const carry = (type, at, data) =>
    send('Input.dispatchDragEvent', { type, x: at.x * scale(), y: at.y * scale(), data })
  async function attach(thing, files) {
    const about = await ask(thing, facts)
    let target = thing
    if (about.type !== 'file') {
      // A button of the page that opens the list of files.
      chooser = undefined
      await press(thing)
      for (let n = 0; n < 20 && !chooser; n++) await wait(50)
      if (!chooser?.node) throw trouble('no_chooser')
      target = chooser
    }
    await send('DOM.setFileInputFiles', { files, backendNodeId: target.node }, target.sid)
  }

  function thing(n) {
    const found = things.get(n)
    if (!found) throw trouble('gone')
    return found
  }
  /** What lies at a place of the picture, in thousandths of its width and height. */
  async function under(at) {
    const { cssLayoutViewport: v } = await send('Page.getLayoutMetrics')
    const point = { x: (at.x / 1000) * v.clientWidth, y: (at.y / 1000) * v.clientHeight }
    const { backendNodeId, frameId } = await send('DOM.getNodeForLocation', {
      x: Math.round(point.x + v.pageX),
      y: Math.round(point.y + v.pageY),
      includeUserAgentShadowDOM: false
    }).catch(() => ({}))
    return {
      point,
      wide: v.clientWidth,
      thing: backendNodeId && { sid: '', frame: frameId, node: backendNodeId }
    }
  }

  /** Everything that says how serious a step is, before anything happens. */
  async function about(step) {
    await hold()
    if (step.at) {
      const { thing } = await under(step.at)
      if (!thing) return { url: wc.getURL() }
      const near = await ask(thing, function () {
        const el = this.nodeType === 1 ? this : this.parentElement
        const own = el?.closest('a[href],button,input,select,textarea,label,[role],[onclick]') ?? el
        return (own?.getAttribute('aria-label') || own?.innerText || own?.value || '').slice(0, 160)
      }).catch(() => '')
      return { url: wc.getURL(), name: cut(near, 160), kind: 'spot', ...(await ask(thing, facts)) }
    }
    if (step.on === undefined) {
      // A key goes to whatever has the keyboard.
      const focused = await run(`(() => {
        let now = document.activeElement
        while (now?.shadowRoot?.activeElement) now = now.shadowRoot.activeElement
        return now && now !== document.body ? (${facts}).call(now) : undefined
      })()`).catch(() => undefined)
      return { url: wc.getURL(), ...focused, secret: focused && secret(focused) }
    }
    const one = thing(step.on)
    const known = await ask(one, facts)
    return {
      url: wc.getURL(),
      ...known,
      name: one.name,
      kind: one.kind,
      field: known.name,
      secret: secret({ ...known, label: [known.label, one.name].join(' ') })
    }
  }

  async function act(step) {
    await hold()
    calmAt = 0
    if (question) throw trouble('question')
    acting++
    awake(true)
    try {
      switch (step.do) {
        case 'click':
          if (step.at) await click((await under(step.at)).point, step)
          else await press(thing(step.on), step)
          break
        case 'type':
          if (step.on !== undefined) await write(thing(step.on), step.text ?? '', step)
          else {
            const { secret: hidden } = await about({})
            if (hidden && !step.own) throw trouble('secret')
            await send('Input.insertText', { text: step.text ?? '' })
          }
          if (step.enter && !question) {
            await wait(watched() ? 160 : 40)
            await key('Enter')
          }
          break
        case 'choose':
          await choose(thing(step.on), step.text ?? '')
          break
        case 'key':
          if (step.on !== undefined) await press(thing(step.on))
          for (let n = 0; n < Math.min(step.times ?? 1, 40) && !question; n++) await key(step.key)
          break
        case 'hover':
          await goTo(await aim(thing(step.on)))
          break
        case 'drag':
          await drag(thing(step.on), thing(step.to))
          break
        case 'attach':
          await attach(thing(step.on), step.files)
          break
        case 'scroll': {
          const { cssLayoutViewport: v } = await send('Page.getLayoutMetrics')
          const at = step.on === undefined ? undefined : await aim(thing(step.on))
          const spot = at && !at.hidden ? at : { x: v.clientWidth / 2, y: v.clientHeight / 2 }
          if (step.to === 'top' || step.to === 'bottom')
            await run(`scrollTo({ top: ${step.to === 'top' ? 0 : 1e7}, behavior: 'instant' })`)
          else {
            const far = Math.round((step.to === 'up' ? -0.85 : 0.85) * v.clientHeight * scale())
            await mouse('mouseWheel', spot, { deltaX: 0, deltaY: far })
          }
          await wait(200)
          break
        }
        case 'open':
          moving = true
          pointer = undefined
          navigate(step.url)
          break
        case 'back':
        case 'forward':
        case 'reload': {
          const history = wc.navigationHistory
          if (step.do === 'back' && history.canGoBack()) history.goBack()
          else if (step.do === 'forward' && history.canGoForward()) history.goForward()
          else if (step.do === 'reload') wc.reload()
          else throw trouble('no_history')
          await wait(80)
          break
        }
        case 'wait': {
          const until = Date.now() + Math.min(step.seconds ?? 10, 20) * 1000
          const has = JSON.stringify((step.text ?? '').toLowerCase())
          while (Date.now() < until && !question && !theirs) {
            if (
              step.text &&
              !moving &&
              (await run(`document.body?.innerText.toLowerCase().includes(${has})`).catch(() => false))
            )
              return result()
            await wait(200)
          }
          if (step.text) throw trouble('not_there')
          break
        }
        default:
          throw trouble('unknown_step')
      }
      await settle(step.do === 'open' ? 15000 : 9000)
      if (theirs) throw trouble('taken')
      if (coming.size) await Promise.race([Promise.allSettled(coming), wait(8000)])
      return result()
    } finally {
      if (!--acting) awake(false)
    }
  }
  const result = () => ({
    events: events.splice(0),
    ...(question ? { question: asks() } : {})
  })

  /** Shows what it is about to use, for someone who is asked about it first. */
  async function point(step) {
    await hold()
    awake(true)
    try {
      if (step.at) return await goTo((await under(step.at)).point)
      if (step.on === undefined) return
      const at = await aim(thing(step.on))
      if (!at.hidden) await goTo(at, at.box)
    } finally {
      if (!acting) awake(false)
    }
  }

  return {
    hold,
    release,
    about,
    point,
    act,
    /** The answer to what the page itself has asked. */
    async answer(yes, words) {
      if (!question) return result()
      calmAt = 0
      question.reply(yes, words)
      await wait(30)
      await settle()
      return result()
    },
    /** The page as text. Without `whole` only what is new since it was last read, if that is less. */
    async look({ whole = true } = {}) {
      await reach()
      await settle()
      const now = await read()
      const { lines, ...rest } = now
      const same = shown.lines && shown.url.split('#')[0] === now.url.split('#')[0]
      const changed = !whole && same ? changes(shown.lines, lines) : undefined
      shown = { url: now.url, lines }
      // Whoever sits in front of it sees that it was read.
      void draw({ on: true, name: name(), ...(on ? { at: pointer } : {}) }).catch(() => {})
      clearTimeout(glance)
      if (!on) glance = setTimeout(() => void (on ? 0 : release().catch(() => {})), theirs ? 0 : 1200)
      return { ...rest, ...(changed ? { changed } : { lines }) }
    },
    /** As it looks right now, without the hand unless someone wants to follow it. */
    async picture({ width = 1280, quality = 78, hand = false } = {}) {
      const away = !hand && !moving && !question
      if (away) await run('globalThis.aiboHand?.hide(true)').catch(() => {})
      try {
        const image = await wc.capturePage()
        if (image.isEmpty()) return
        const size = image.getSize()
        const small = size.width > width ? image.resize({ width, quality: 'best' }) : image
        const part = (n, whole) => Math.round((n * scale() * 1000) / whole)
        return {
          data: small.toJPEG(quality),
          ...(pointer && !moving
            ? { at: { x: part(pointer.x, size.width), y: part(pointer.y, size.height) } }
            : {})
        }
      } finally {
        if (away) await run('globalThis.aiboHand?.hide(false)').catch(() => {})
      }
    },
    /** Hands the page to the person, or takes it back. `far` is someone who sees only its picture. */
    async leave(person, far = false) {
      theirs = person
      if (afar && !far && bug.isAttached())
        await send('Emulation.setScrollbarsHidden', { hidden: false }).catch(() => {})
      afar = person && far
      if (afar) {
        await take()
        await send('Emulation.setScrollbarsHidden', { hidden: true }).catch(() => {})
        await run('globalThis.aiboHand?.remove()').catch(() => {})
      } else if (person) await release()
    },
    touch,
    /** How wide its content really is, in a place this narrow. */
    wide: () => run('document.scrollingElement?.scrollWidth ?? 0').catch(() => 0),
    /** Something happened beside the page, such as a file that was saved. */
    note: (text) => void events.push(text),
    /** A step has set this off and is not over before it has ended, within reason. */
    wait(job) {
      coming.add(job)
      void job.finally(() => coming.delete(job))
    },
    get acting() {
      return acting > 0
    },
    /** Whether this is a key of its own, on its way to the page. */
    gives: (input) => mine.includes(input.type + input.key),
    get holds() {
      return on
    },
    get theirs() {
      return theirs
    },
    get question() {
      return asks()
    }
  }
}

/** What the browser knows of every element of a document, by the number both sides use for it. */
function elements(doc, strings, most) {
  const { nodes, layout } = doc
  const clickable = new Set(nodes.isClickable?.index)
  const seen = new Map()
  layout.nodeIndex.forEach((at, i) => {
    if (!seen.has(at)) seen.set(at, { style: layout.styles[i], box: layout.bounds[i] })
  })
  const cursor = (at) => {
    for (let n = at; n >= 0; n = nodes.parentIndex[n]) {
      const known = seen.get(n)
      if (known?.style.length) return strings[known.style[0]]
    }
  }
  const dom = new Map()
  nodes.backendNodeId.forEach((id, at) => {
    if (nodes.nodeType[at] !== 1) return
    const tag = strings[nodes.nodeName[at]].toUpperCase()
    const known = seen.get(at)
    const list = nodes.attributes[at] ?? []
    const attr = {}
    for (let i = 0; i < list.length; i += 2) attr[strings[list[i]]] = strings[list[i + 1]]
    const display = known?.style.length ? strings[known.style[1]] : ''
    const [, , width = 0, height = 0] = known?.box ?? []
    const size = width * height
    const pointed =
      cursor(at) === 'pointer' && cursor(nodes.parentIndex[at]) !== 'pointer' && display !== ''
    const editable = attr.contenteditable
    dom.set(id, {
      tag,
      type: attr.type?.toLowerCase(),
      href: attr.href,
      autocomplete: attr.autocomplete,
      name: attr.name,
      id: attr.id,
      rich: editable !== undefined && editable !== 'false',
      inline: display.startsWith('inline'),
      block: !!display && !display.startsWith('inline') && display !== 'contents',
      pointer: pointed,
      press:
        (clickable.has(at) || pointed) &&
        size > 0 &&
        size < most &&
        !/^(HTML|BODY|LABEL|IFRAME|FORM|MAIN|OPTION)$/.test(tag),
      hint: cut(attr.title || attr.id || attr.class, 40)
    })
  })
  return dom
}

module.exports = { handOn, parseKey }
