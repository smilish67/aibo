// What Core may do with the programs of this PC while Aibo works: read their windows, use them, show
// how they look. Only on Windows. The helper beside this file does it (windows/); here is what a
// window means to Aibo: numbers on its things, what has changed, and whose turn it is.
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const { createInterface } = require('node:readline')
const { changes, cut } = require('./outline.cjs')
const { about, question, signs, windowOutline } = require('./window-outline.cjs')

const minutes = 60_000
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const trouble = (code, detail) => Object.assign(Error(code), { code, detail })

// --- Programs she stays out of ---------------------------------------------------------------------
// In a terminal every word is a command, and Core has terminals of its own where it asks first. What
// keeps passwords or guards this PC is nobody's business but the person's.
const terminals =
  /^(?:cmd|powershell|pwsh|windowsterminal|wt|conhost|openconsole|wsl|bash|mintty|alacritty|wezterm-gui|putty|kitty|conemu(?:64|c64)?|hyper|tabby|warp|termius|mobaxterm)\.exe$/
const secrets =
  /^(?:1password|bitwarden|keepass|keepassxc|lastpass|dashlane|enpass|nordpass|protonpass|roboform)\.exe$/
const guards =
  /^(?:consent|credentialuibroker|logonui|lockapp|sechealthui|securityhealthhost|regedit|mmc|taskmgr|gpedit|secpol)\.exe$/
function kept({ id, path, above }, ours) {
  const file = (path.split(/[\\/]/).pop() || id.split('|')[0]).toLowerCase()
  if (path.toLowerCase() === ours) return 'aibo'
  if (terminals.test(file)) return 'terminal'
  if (secrets.test(file)) return 'secrets'
  if (guards.test(file) || /SecHealthUI|CredDialogHost|LockApp/i.test(id)) return 'guard'
  if (above) return 'above'
}

// --- The helper ---------------------------------------------------------------------------------------
function helper(heard, ended) {
  const system = process.env.SystemRoot ?? 'C:\\Windows'
  const child = spawn(
    join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    [
      ...['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'],
      ...['-File', join(__dirname, 'windows', 'start.ps1')]
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
  )
  let asked = 0
  let over = false
  const waiting = new Map()
  const ready = Promise.withResolvers()
  const late = setTimeout(() => ready.reject(trouble('unavailable')), 20000)
  ready.promise.catch(() => {}).finally(() => clearTimeout(late))
  function end() {
    if (over) return
    over = true
    ready.reject(trouble('unavailable'))
    for (const { reject } of waiting.values()) reject(trouble('unavailable'))
    waiting.clear()
    ended()
  }
  child.once('error', end)
  child.once('exit', end)
  child.stdin.on('error', () => {})
  createInterface({ input: child.stdout }).on('line', (line) => {
    let said
    try {
      said = JSON.parse(line)
    } catch {
      return
    }
    if (said.event === 'ready') return ready.resolve()
    if (said.event) return heard(said)
    const job = waiting.get(said.reply)
    waiting.delete(said.reply)
    if (said.error) job?.reject(trouble(said.error, said.detail ?? undefined))
    else job?.resolve(said.value)
  })
  return {
    async ask(op, more = {}, ms = 15000) {
      await ready.promise
      const ask = ++asked
      const job = Promise.withResolvers()
      const timer = setTimeout(() => job.reject(trouble('stuck')), ms)
      waiting.set(ask, job)
      child.stdin.write(JSON.stringify({ ask, op, ...more }) + '\n')
      return job.promise.finally(() => {
        clearTimeout(timer)
        waiting.delete(ask)
      })
    },
    // It ends by itself when nobody talks to it any more.
    stop: () => child.stdin.end()
  }
}

/** `over` draws the hand above the window (over.cjs). `tell` reports what the person does. */
function handsOnPrograms({ tell, over, ours = process.execPath.toLowerCase() }) {
  let hand
  let idle
  const windows = new Map()

  function ask(op, more, ms) {
    clearTimeout(idle)
    if (!hand) {
      const mine = helper(heard, () => hand === mine && (hand = undefined))
      hand = mine
    }
    idle = setTimeout(() => {
      if (![...windows.values()].some((w) => w.busy)) hand?.stop()
    }, 15 * minutes)
    return hand.ask(op, more, ms)
  }
  function heard({ event, window, ...more }) {
    const it = windows.get(window)
    if (!it) return
    if (event === 'place') {
      it.box = more.box
      it.shown = more.shown
      it.front = more.front
      over?.place(it)
    } else if (event === 'closed') {
      over?.off(it)
      windows.delete(window)
      it.gone = true
      it.stop?.('closed')
      tell({ app: { window, what: 'closed' } })
    } else if (event === 'taken') {
      it.theirs = true
      over?.off(it)
      it.stop?.('taken')
      tell({ app: { window, what: 'taken' } })
    }
  }

  // --- Windows ------------------------------------------------------------------------------------------
  const plain = ({ window, title, folded, of, app }) => ({
    window,
    title,
    folded,
    of,
    app: { id: app.id, name: app.name },
    kept: kept(app, ours)
  })
  const all = async () => (await ask('list')).windows.map(plain).filter((w) => w.kept !== 'aibo')
  // A dialog belongs to its window and is read with it.
  const list = async () => ({ windows: (await all()).filter((w) => w.of === w.window) })
  async function find(window) {
    const known = windows.get(window)
    if (known) return known
    const now = plain(await ask('about', { window }))
    if (now.kept) throw trouble(now.kept)
    const it = {
      ...now,
      numbers: new Map(),
      things: new Map(),
      last: 0,
      nodes: [],
      busy: 0
    }
    windows.set(window, it)
    return it
  }

  // --- Reading --------------------------------------------------------------------------------------------
  /** A number stays with its thing, also in programs that make everything anew all the time. */
  function numbering(it, all) {
    const present = new Set()
    const nodes = []
    const visit = (node, window) => {
      present.add(node.key)
      nodes.push({ node, window })
      for (const child of node.inside ?? []) visit(child, window)
    }
    for (const window of all) if (window.node) visit(window.node, window)
    it.nodes = nodes
    // What stands behind a question of the program is only out of sight until that is answered.
    const lost = new Map()
    for (const [key, known] of it.numbers) {
      const gone = !present.has(key)
      if (gone && !known.gone) lost.set(known.sign, [...(lost.get(known.sign) ?? []), key])
      known.gone = gone
    }
    if (it.numbers.size > 6000)
      for (const [key, known] of it.numbers) if (known.gone) it.numbers.delete(key)
    const of = new Map(nodes.map(({ node, window }) => [node, window]))
    it.things = new Map()
    it.question = undefined
    const asks = new Map()
    for (const window of all) {
      if (!window.node) continue
      const asked = window.top ? undefined : question(window.node)
      it.question ??= asked
      asks.set(window, { question: asked, signs: signs(window.node) })
    }
    return (node, { kind, name }) => {
      const sign = [kind, name, /^\d*$/.test(node.id ?? '') ? '' : node.id].join('|')
      let known = it.numbers.get(node.key)
      // A line of a long list is used again for another one while it scrolls.
      if (known && known.sign !== sign && ['option', 'row', 'treeitem'].includes(kind)) known = undefined
      if (!known) {
        const same = lost.get(sign)
        const [before] = same?.length === 1 ? same.splice(0) : []
        known = { n: it.numbers.get(before)?.n ?? ++it.last, sign }
        if (before) it.numbers.delete(before)
      }
      it.numbers.set(node.key, known)
      const window = of.get(node)
      it.things.set(known.n, {
        ...about(node, { box: window?.node?.box, scale: window?.scale }),
        ...asks.get(window)
      })
      return known.n
    }
  }
  /** A window made with web technology only describes its page once someone asks. */
  const asleep = ({ windows: all }) => {
    const top = all.find((w) => w.top)?.node
    if (!/^Chrome_WidgetWin|^MozillaWindow/.test(top?.kind ?? '')) return false
    const page = (node) => (node.type === 50030 && node.inside?.length > 0) || !!node.inside?.some(page)
    return !page(top)
  }
  /** A question that has just come up gets its buttons a moment later. */
  const unfinished = ({ windows: all }) => {
    const answers = (node) => node.type === 50000 || !!node.inside?.some(answers)
    return all.some(({ top, title, node }) => !top && title && node && !answers(node))
  }
  async function read(it) {
    const once = () => ask('read', { window: it.window, quick: it.asks || undefined }, 30000)
    let seen = await once()
    for (let n = 0; n < 8 && !it.awake && asleep(seen); n++) {
      await wait(250)
      seen = await once()
    }
    it.awake = true
    for (let n = 0; n < 4 && unfinished(seen); n++) {
      await wait(150)
      seen = await once()
    }
    it.asks = seen.windows.some((w) => w.waits)
    it.title = seen.windows.find((w) => w.top)?.title ?? it.title
    const lines = windowOutline(seen.windows, numbering(it, seen.windows))
    if (seen.cut) lines.push('(There is more in this window than fits here.)')
    return lines
  }
  const parent = (it, key) => it.nodes.find(({ node }) => node.inside?.some((c) => c.key === key))?.node

  // --- Doing ------------------------------------------------------------------------------------------------
  function thing(it, n) {
    const found = it.things.get(n)
    if (!found) throw trouble('gone')
    return found
  }
  /** The smallest thing at a place of the picture that a press does something to. */
  function under(it, { x, y }) {
    const [left, top, width, height] = it.box ?? it.nodes[0]?.node.box ?? [0, 0, 0, 0]
    const at = { x: left + (width * x) / 1000, y: top + (height * y) / 1000 }
    let best
    for (const found of it.things.values()) {
      const [l, t, w, h] = found.box ?? []
      if (!(at.x >= l && at.x < l + w && at.y >= t && at.y < t + h)) continue
      if (!best || w * h <= best.box[2] * best.box[3]) best = found
    }
    return best
  }
  /** What scrolls around a thing, or the largest part of the window that does. */
  function scrolls(it, key) {
    for (
      let node = key && it.nodes.find((n) => n.node.key === key)?.node;
      node;
      node = parent(it, node.key)
    )
      if (node.scrolls) return node.key
    let best
    for (const { node } of it.nodes)
      if (node.scrolls && node.box && (!best || node.box[2] * node.box[3] > best.box[2] * best.box[3]))
        best = node
    return best?.key
  }
  /** Stops what is on its way as soon as the person goes on themself or closes the window. */
  async function minding(it, job) {
    const stop = Promise.withResolvers()
    stop.promise.catch(() => {})
    // A press may well be meant to close it.
    it.stop = (why) =>
      why === 'closed'
        ? stop.resolve(after(it, it.before ?? new Set([it.window])))
        : stop.reject(trouble(why))
    it.busy++
    try {
      return await Promise.race([job(), stop.promise])
    } finally {
      it.busy--
      it.stop = undefined
    }
  }
  const middle = ([left, top, width, height]) => ({ x: left + width / 2, y: top + height / 2 })
  async function show(it, box, ring) {
    if (!box) return
    it.at = middle(box)
    await over?.to(it, it.at, ring ? box : undefined)
  }
  async function hold(it) {
    if (it.theirs) throw trouble('taken')
    if (it.held) return
    it.held = true
    await ask('hold', { window: it.window, over: await over?.on(it) })
  }
  /** A press that made the program ask something only comes back once that is answered. Until then the
      program says nothing more to the helper that pressed, but it does to a new one. */
  async function renew(it) {
    hand.stop()
    hand = undefined
    it.asks = true
    it.held = false
    await hold(it)
    await read(it)
  }
  async function act(it, step, own) {
    await hold(it)
    const { window } = it
    const one = step.on === undefined ? undefined : thing(it, step.on)
    // A key goes to where it wrote last.
    const field = step.do === 'key' && !one ? it.field && it.things.get(it.field) : undefined
    if (step.do === 'wait') {
      const until = Date.now() + Math.min(step.seconds ?? 10, 20) * 1000
      const has = (step.text ?? '').toLowerCase()
      while (Date.now() < until) {
        if (has && (await read(it)).join('\n').toLowerCase().includes(has)) return { events: [] }
        await wait(400)
      }
      if (has) throw trouble('not_there')
      return { events: [] }
    }
    const before = (it.before = new Set((await all()).map((w) => w.window)))
    if (one?.box) await show(it, (await ask('thing', { window, key: one.key })).box ?? one.box)
    else if (step.at) {
      const [left, top, width, height] = it.box ?? [0, 0, 0, 0]
      await show(it, [left + (width * step.at.x) / 1000, top + (height * step.at.y) / 1000, 0, 0])
    }
    over?.press(it, step.do)
    const { pending } = await ask(
      'act',
      {
        window,
        step: {
          do: step.do,
          key: (one ?? field)?.key,
          expect: step.expect,
          at: step.at,
          text: step.text,
          add: step.add,
          enter: step.enter,
          own,
          // In the box of a message Enter sends it, so a new line needs another key.
          message: step.do === 'type' && !(one?.share >= 0.45),
          press: step.key,
          times: step.times ?? (step.do === 'scroll' ? 1 : undefined),
          to: step.to,
          onto: step.do === 'drag' ? thing(it, step.onto).key : undefined,
          area: step.do === 'scroll' ? scrolls(it, one?.key) : undefined
        }
      },
      60000
    )
    if (step.do === 'type') it.field = step.on
    await ask('calm', { window, most: step.do === 'close' ? 900 : 1800 }).catch((error) => {
      if (error.code !== 'closed') throw error
    })
    if (pending) await renew(it)
    return after(it, before)
  }
  /** It may have led to another window, or away from this one. */
  async function after(it, before) {
    const now = await all()
    const events = []
    let asks = false
    const called = (w) => `window ${w.window} ${JSON.stringify(cut(w.title, 100))}`
    for (const w of now) {
      if (before.has(w.window)) continue
      if (w.of === it.window) {
        asks = true
        events.push(`It opened a dialog: ${JSON.stringify(cut(w.title, 100))}`)
      } else if (w.of !== w.window) continue
      else if (w.app.id === it.app.id) events.push(`It opened a new window: ${called(w)}`)
      else events.push(`Another program opened: ${w.app.name}`)
    }
    const gone = !now.some((w) => w.window === it.window)
    if (gone) {
      const others = now.filter(
        (w) => w.app.id === it.app.id && w.of === w.window && before.has(w.window)
      )
      events.push(
        'The window is closed now.' +
          (others.length ? ' This program still has ' + others.map(called).join(', ') : '')
      )
    }
    return { events, gone, asks }
  }
  const facts = (it) => ({ title: it.title, app: it.app })

  return {
    'app.list': list,
    /** Programs of the start menu by a name the person may have used. */
    async 'app.find'({ name }) {
      const found = await ask('find', { name })
      return found
        .map(({ id, name, path }) => ({ id, name, kept: kept({ id, path, above: false }, ours) }))
        .filter((a) => a.kept !== 'aibo')
    },
    'app.open': async ({ id }) => plain(await ask('open', { id }, 25000)),
    async 'app.look'({ window, whole = true, name }) {
      const it = await find(window)
      if (name) it.name = name
      if (!it.theirs) await hold(it)
      const lines = await read(it)
      const changed = !whole && it.lines ? changes(it.lines, lines) : undefined
      it.lines = lines
      return { ...facts(it), ...(changed ? { changed } : { lines }), theirs: !!it.theirs }
    },
    /** What the policy has to know of the thing before a step. */
    async 'app.about'({ window, step }) {
      const it = await find(window)
      if (step.at) {
        const one = under(it, step.at)
        return { ...facts(it), kind: 'spot', ...one, key: undefined, options: undefined }
      }
      // A key goes to where it wrote last, or else to whatever the program has in hand.
      const n = step.on ?? (it.things.has(it.field) ? it.field : undefined)
      const now = await (n === undefined
        ? ask('focused', { window })
        : ask('thing', { window, key: thing(it, n).key }))
      if (!now) return { ...facts(it), question: it.question }
      const one =
        n === undefined ? { ...about(now, it.nodes[0]?.node), question: it.question } : thing(it, n)
      return {
        ...facts(it),
        ...one,
        says: now.name ?? '',
        value: now.value ?? one.value,
        off: now.off,
        key: undefined,
        options: undefined
      }
    },
    /** Shows what it is about to use, for someone who is asked about it first. */
    async 'app.point'({ window, step }) {
      const it = await find(window)
      const one = step.on === undefined ? undefined : thing(it, step.on)
      if (one) await show(it, (await ask('thing', { window, key: one.key })).box ?? one.box, true)
    },
    async 'app.act'({ window, step }) {
      const it = await find(window)
      return { ...(await minding(it, () => act(it, step))), ...facts(it) }
    },
    async 'app.picture'({ window, width = 1280, quality = 78, hand: follow }) {
      const it = await find(window)
      const { data, box } = await ask('picture', { window, width, quality })
      it.box = box
      const part = (n, from, all) => Math.round(((n - from) * 1000) / all)
      return {
        data,
        ...(follow && it.at
          ? { at: { x: part(it.at.x, box[0], box[2]), y: part(it.at.y, box[1], box[3]) } }
          : {})
      }
    },
    /** The person does something themself, or is done with it. */
    async 'app.leave'({ window, person }) {
      const it = await find(window)
      it.theirs = person
      if (person) {
        over?.off(it)
        it.held = false
        await ask('mind', { on: false })
        await ask('show', { window })
      } else await hold(it)
    },
    /** For the person to see, in front of everything else. */
    'app.show': async ({ window }) => void (await ask('show', { window: (await find(window)).window })),
    /** The person touches its picture on their phone. */
    async 'app.touch'({ window, step }) {
      const it = await find(window)
      it.theirs = false
      await hold(it)
      // They write their password themself, so that is allowed.
      const doing = (what) => minding(it, () => act(it, what, true))
      let one
      if (step.do === 'tap') {
        await read(it)
        one = under(it, step)
        const n = [...it.things].find(([, t]) => t === one)?.[0]
        // A list that does not say what is in it opens, and the next touch picks from it.
        const field = one?.options?.length || one?.secret || (one?.writes && one.kind !== 'combobox')
        if (field) it.field = n
        else
          await doing(
            n === undefined ? { do: 'click', at: { x: step.x, y: step.y } } : { do: 'click', on: n }
          )
        if (!field) return {}
      } else if (step.do === 'scroll') {
        await doing({ do: 'scroll', at: step, to: step.dy > 0 ? 'down' : 'up' })
        return {}
      } else if (step.do === 'type' && it.field)
        await doing({ do: 'type', on: it.field, text: step.text, add: step.add })
      else if (step.do === 'choose' && it.field) {
        await doing({ do: 'choose', on: it.field, text: step.text })
        return {}
      } else if (step.do === 'key') await doing({ do: 'key', key: step.key })
      else return {}
      one ??= it.field && it.things.get(it.field)
      if (!one) return {}
      const label = one.name.slice(0, 60)
      if (one.secret) return { field: { kind: 'password', label, value: '' } }
      return {
        field: {
          kind: 'text',
          many: one.many,
          label,
          options: one.options.length ? one.options.slice(0, 400) : undefined,
          value: one.value.slice(0, 4000),
          adds: one.value.length > 4000
        }
      }
    },
    'app.now': async ({ window }) => ({ running: windows.has(window) }),
    /** The request is over. */
    async 'app.free'() {
      for (const it of windows.values()) over?.off(it)
      windows.clear()
      if (hand) await ask('free')
    }
  }
}
module.exports = { handsOnPrograms, kept }
