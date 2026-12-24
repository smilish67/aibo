// Terminal sessions belong to the app, not to the tab that shows them. A session goes on after its
// tab closes, keeps its own copy of the screen, and can be looked at again from anywhere.
const { EventEmitter } = require('node:events')
const { release } = require('node:os')
const { Terminal } = require('@xterm/headless')
const { SerializeAddon } = require('@xterm/addon-serialize')
const { Unicode11Addon } = require('@xterm/addon-unicode11')
const { read, answer, Reports } = require('./status.cjs')
const theme = require('./terminal-theme.json')

const build = Number(release().split('.')[2])
// ConPTY settings adapted from Orca 2f5fbb38, Copyright (c) 2026 Lovecast Inc.
// MIT, see ORCA-LICENSE.txt and docs/ux/terminal.md.
const windowsPty =
  process.platform === 'win32'
    ? { backend: 'conpty', ...(build >= 21376 ? { buildNumber: build } : {}) }
    : undefined
const keyOf = ({ projectId, areaId, tabId }) => JSON.stringify([projectId, areaId, tabId])

function launch({ file, args, cwd, env }, cols, rows) {
  // Never let node-pty supply its default shell, cwd or process environment.
  if (
    !file ||
    typeof file !== 'string' ||
    !Array.isArray(args) ||
    !args.every((arg) => typeof arg === 'string') ||
    !cwd ||
    typeof cwd !== 'string' ||
    !env ||
    typeof env !== 'object' ||
    Array.isArray(env) ||
    !Object.values(env).every((value) => typeof value === 'string')
  )
    throw new Error()
  const { spawn } = require('node-pty')
  return spawn(file, args, {
    name: 'xterm-256color',
    cwd,
    env: { ...env },
    cols,
    rows,
    useConptyDll: process.platform === 'win32'
  })
}

// Programs ask their terminal for its colours. The answer must not depend on a tab being open.
const wide = (hex) => 'rgb:' + [1, 3, 5].map((i) => hex.slice(i, i + 2).repeat(2)).join('/')
const named = [
  ...['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'],
  ...['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White'].map((c) => 'bright' + c)
]
function colour(index) {
  if (index < 16) return theme[named[index]]
  const byte = (n) => n.toString(16).padStart(2, '0')
  if (index >= 232) return '#' + byte(8 + (index - 232) * 10).repeat(3)
  const step = (n) => byte(n ? 55 + n * 40 : 0)
  const at = index - 16
  return '#' + step(Math.floor(at / 36)) + step(Math.floor(at / 6) % 6) + step(at % 6)
}
function colours(id, data) {
  const asked = data.split(';')
  if (!asked.includes('?')) return
  if (id === 4) {
    let reply = ''
    for (let i = 0; i + 1 < asked.length; i += 2)
      if (/^\d{1,3}$/.test(asked[i]) && Number(asked[i]) < 256 && asked[i + 1] === '?')
        reply += '\x1b]4;' + asked[i] + ';' + wide(colour(Number(asked[i]))) + '\x1b\\'
    return reply
  }
  return asked
    .map((value, i) => ({ value, code: id + i }))
    .filter(({ value, code }) => value === '?' && code <= 12)
    .map(({ code }) => {
      const hex = theme[{ 10: 'foreground', 11: 'background', 12: 'cursor' }[code]]
      return '\x1b]' + code + ';' + wide(hex) + '\x1b\\'
    })
    .join('')
}

/** The last lines on a screen, as plain text. */
function tail(term, most) {
  const { active } = term.buffer
  const rows = []
  let rest = ''
  for (let y = active.baseY + term.rows - 1; y >= 0 && rows.length < most; y--) {
    const line = active.getLine(y)
    const text = (line?.translateToString(!rest) ?? '') + rest
    rest = line?.isWrapped ? text : ''
    if (!line?.isWrapped && (rows.length || text.trim())) rows.push(text.trimEnd())
  }
  return rows.reverse().join('\n')
}

const mega = 1024 * 1024
class Sessions extends EventEmitter {
  #all = new Map()

  get(target) {
    return this.#all.get(keyOf(target))
  }
  list() {
    return [...this.#all.values()].map((s) => this.#sum(s))
  }

  /** Show a session in a window. It starts when it is not running yet. */
  open(target, viewer, cols, rows, spec) {
    const s = this.get(target) ?? this.start(target, spec, cols, rows)
    const before = s.viewer
    if (before && before !== viewer) {
      s.viewer = undefined
      before.send({ type: 'moved' })
    }
    s.viewer = viewer
    viewer.pending = viewer.base = 0
    this.#resize(s, cols, rows)
    viewer.send({ type: 'ready', windowsPty })
    this.#sync(s, viewer)
  }
  start(target, spec, cols = 120, rows = 34) {
    if (this.get(target)) throw Error('running')
    const term = new Terminal({
      cols,
      rows,
      windowsPty,
      scrollback: 5000,
      logLevel: 'off',
      allowProposedApi: true
    })
    const picture = new SerializeAddon()
    term.loadAddon(picture)
    term.loadAddon(new Unicode11Addon())
    term.unicode.activeVersion = '11'
    const s = {
      key: keyOf(target),
      enter: spec.enter,
      target: { projectId: target.projectId, areaId: target.areaId, tabId: target.tabId },
      term,
      picture,
      pty: launch(spec, cols, rows),
      reports: new Reports(),
      // Characters its own screen has not taken in yet.
      behind: 0,
      paused: false,
      viewer: undefined,
      waiting: [],
      born: Date.now(),
      heard: Date.now()
    }
    this.#all.set(s.key, s)
    this.#listen(s)
    this.#changed(s)
    return s
  }

  #listen(s) {
    const { term, pty } = s
    // The app itself answers what a program asks its terminal, so the answer
    // also comes while nobody looks. The visible terminal stays silent.
    const tell = (data) => {
      if (data && !s.over) pty.write(data)
    }
    term.onData(tell)
    for (const id of [4, 10, 11, 12])
      term.parser.registerOscHandler(id, (data) => {
        const reply = colours(id, data)
        tell(reply)
        return reply !== undefined
      })
    term.parser.registerOscHandler(7501, (data) => {
      const report = read(data)
      if (report === 'ask') tell(answer)
      else if (report) {
        s.spoke = true
        if (report.state === 'working') s.worked = true
        s.reports.apply(report)
        this.#changed(s)
      }
      return true
    })
    // A shell draws its prompt again: whatever ran in it is over.
    term.parser.registerOscHandler(133, (data) => {
      if (/^A(;|$)/.test(data)) {
        s.reports.rest(false)
        this.#changed(s)
      }
      return false
    })
    term.parser.registerEscHandler({ final: 'c' }, () => {
      s.reports.apply({ state: 'clear', id: '' })
      this.#changed(s)
      return false
    })
    term.onTitleChange((title) => {
      s.heading = title.slice(0, 300)
      this.#changed(s)
    })
    pty.on?.('error', (err) => {
      // Unix PTYs report EIO at EOF. Let onExit deliver the actual status.
      if (err.code !== 'EIO' && err.code !== 'EAGAIN') this.#over(s, { type: 'error' })
    })
    pty.onExit(({ exitCode, signal }) => this.#over(s, { type: 'exit', exitCode, signal }))
    pty.onData((data) => {
      if (s.over) return
      s.heard = Date.now()
      if (s.enter) {
        // The first command of a shell waits until its prompt has settled.
        clearTimeout(s.settling)
        s.settling = setTimeout(() => {
          if (s.enter && !s.over) pty.write(s.enter + '\r')
          s.enter = undefined
        }, 400)
      }
      s.behind += data.length
      term.write(data, () => {
        s.behind -= data.length
        this.#flow(s)
      })
      const v = s.viewer
      if (v?.held) v.held.push(data)
      else if (v && !v.lost) this.#give(s, v, data)
      this.#flow(s)
    })
  }

  #give(s, viewer, data) {
    // Count unparsed UTF-16 units. Bound the queue even for hidden terminals.
    viewer.pending += data.length
    viewer.send({ type: 'data', data })
  }
  #flow(s) {
    if (s.over) return
    const v = s.viewer
    const queued = v && !v.lost ? v.pending - (v.base ?? 0) : 0
    if (!s.paused && (s.behind >= mega || queued >= mega / 4)) {
      s.paused = true
      s.pty.pause()
      // A minimised window barely draws. It must never hold up the work:
      // let it fall behind, and give it the whole screen when it is back.
      if (queued >= mega / 4)
        s.patience = setTimeout(() => {
          if (s.viewer && s.paused) s.viewer.lost = true
          this.#flow(s)
        }, 700)
    } else if (s.paused && s.behind < mega / 4 && queued < mega / 16) {
      clearTimeout(s.patience)
      s.paused = false
      s.pty.resume()
    }
  }
  /** Give a viewer the whole screen as it is, then everything that follows. */
  #sync(s, viewer, before = '') {
    viewer.lost = false
    const held = (viewer.held = [])
    s.term.write('', () => {
      if (s.viewer !== viewer || viewer.held !== held) return
      viewer.held = undefined
      const picture = before + this.#picture(s)
      if (picture) this.#give(s, viewer, picture)
      // A whole screen is not output that came too fast.
      viewer.base = viewer.pending
      for (const data of held) this.#give(s, viewer, data)
    })
  }
  #picture(s) {
    const screen = s.picture.serialize()
    if (!screen) return ''
    // Two things the serializer leaves out: how the mouse is reported, and a hidden cursor.
    const { coreMouseService, coreService } = s.term._core
    const mouse = { SGR: '\x1b[?1006h', SGR_PIXELS: '\x1b[?1016h' }[coreMouseService?.activeEncoding]
    return screen + (mouse ?? '') + (coreService?.isCursorHidden ? '\x1b[?25l' : '')
  }
  #resize(s, cols, rows) {
    if (s.over || (s.term.cols === cols && s.term.rows === rows)) return
    s.term.resize(cols, rows)
    s.pty.resize(cols, rows)
  }

  // What a window does with the session it shows.
  leave(target, viewer) {
    const s = this.get(target)
    if (s?.viewer !== viewer) return
    s.viewer = undefined
    s.pasting = undefined
    this.#flow(s)
  }
  /** `own`: also what comes in one piece was written by the person, as on the phone. */
  write(target, viewer, text, own = false) {
    const s = this.get(target)
    if (s?.viewer !== viewer) return
    // A line someone is in the middle of writing must not be mixed with another request. What is
    // typed while a dialog is open belongs to the dialog and leaves the line as it was.
    const asked = s.reports.sum().state === 'blocked'
    const { pasted, typed } = this.#pasted(s, text)
    const enter = typed.lastIndexOf('\r')
    if (enter >= 0) s.entered = true
    if (!asked) {
      if (pasted !== undefined) s.draft = true
      if (enter >= 0 || typed === '\x03' || typed === '\x1b') s.draft = false
      if (enter < typed.length - 1 && !/^[\x00-\x1f\x7f]/.test(typed)) s.draft = true
    }
    if (pasted && !own) this.emit('pasted', { target: s.target, text: pasted })
    s.pty.write(text)
  }
  /** What is pasted stands between two marks, and may come in several pieces. No Enter in there sends
   * anything. `typed` is what comes after it. */
  #pasted(s, text) {
    const [begins, ends] = ['\x1b[200~', '\x1b[201~']
    if (s.pasting === undefined) {
      const from = text.indexOf(begins)
      if (from < 0) return { typed: text }
      s.pasting = ''
      text = text.slice(from + begins.length)
    }
    s.pasting += text
    const end = s.pasting.indexOf(ends)
    if (end < 0) return { pasted: '', typed: '' }
    const [pasted, typed] = [s.pasting.slice(0, end), s.pasting.slice(end + ends.length)]
    s.pasting = undefined
    return { pasted, typed }
  }
  resize(target, viewer, cols, rows) {
    const s = this.get(target)
    if (s?.viewer === viewer) this.#resize(s, cols, rows)
  }
  ack(target, viewer, count) {
    const s = this.get(target)
    if (s?.viewer !== viewer || !(count <= viewer.pending)) return
    viewer.pending -= count
    viewer.base = Math.min(viewer.base ?? 0, viewer.pending)
    if (viewer.lost && !viewer.pending) this.#sync(s, viewer, '\x1bc')
    this.#flow(s)
  }
  seen(target) {
    const s = this.get(target)
    if (!s || s.reports.sum().state !== 'done') return
    s.reports.seen()
    this.#changed(s)
  }

  /** Hand a request to the program, in the way a person would paste it. */
  type(target, text) {
    const s = this.get(target)
    if (!s) throw Error('gone')
    if (s.draft) throw Error('busy')
    const say = text
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')
      .trim()
    if (!say) throw Error('empty')
    s.waiting.push(say)
    this.#deliver(s)
    return s.waiting.length ? 'waiting' : 'sent'
  }
  // A program is ready when it says so. One that says nothing is ready once it has been quiet.
  #ready(s) {
    const { state } = s.reports.sum()
    if (state) return state !== 'blocked'
    return Date.now() - s.born > 6000 && Date.now() - s.heard > 1500
  }
  #deliver(s) {
    if (s.over || s.typing || !s.waiting.length) return
    if (!this.#ready(s) || s.draft) {
      clearTimeout(s.later)
      s.later = setTimeout(() => this.#deliver(s), 800)
      return
    }
    const say = s.waiting.shift()
    const wait = (ms) => new Promise((done) => setTimeout(done, ms))
    s.typing = (async () => {
      // Its first report may come a moment before its input line.
      await wait(s.worked ? 50 : 500)
      if (s.over) return
      // A dialog that has opened meanwhile would read the words as its answer.
      if (s.reports.sum().state === 'blocked' || s.draft) return void s.waiting.unshift(say)
      s.pty.write(
        s.term.modes.bracketedPasteMode ? '\x1b[200~' + say + '\x1b[201~' : say.replace(/\n+/g, ' ')
      )
      await wait(250)
      // Enter would answer whatever dialog is open, and only the person does that. The words wait
      // behind it, until then or until the person has started to write something of their own.
      const free = async () => {
        while (!s.over && !s.draft && s.reports.sum().state === 'blocked') await wait(250)
        return !s.over && !s.draft
      }
      if (!(await free())) return
      s.entered = true
      const before = s.reports.sum().state
      s.pty.write('\r')
      // A long paste is sometimes still being taken in when Enter arrives.
      for (let i = 0; i < 12 && before && before !== 'working'; i++) {
        await wait(250)
        if (s.over || s.reports.sum().state !== before) return
      }
      if (before && before !== 'working' && (await free())) s.pty.write('\r')
    })().finally(() => {
      s.typing = undefined
      this.#deliver(s)
    })
  }
  /** What is on its screen. */
  async read(target, most = 120) {
    const s = this.get(target)
    if (!s) throw Error('gone')
    await new Promise((done) => s.term.write('', done))
    return tail(s.term, most).slice(-16000)
  }

  end(target) {
    const s = this.get(target)
    if (!s) return
    // What it says on its way out is not news.
    s.ending = true
    if (s.paused) s.pty.resume()
    s.pty.kill()
    // An agent may take a moment to save its conversation.
    s.last = setTimeout(() => {
      if (!s.over)
        try {
          s.pty.kill(...(process.platform === 'win32' ? [] : ['SIGKILL']))
        } catch {}
    }, 3000)
  }
  /** Everything ends, with the account or with the app. */
  async stopAll(patience = 1500) {
    const all = [...this.#all.values()]
    for (const s of all) {
      const v = s.viewer
      s.viewer = undefined
      try {
        this.end(s.target)
      } catch {}
      v?.send({ type: 'stopped' })
    }
    const until = Date.now() + patience
    while (all.some((s) => !s.over) && Date.now() < until)
      await new Promise((done) => setTimeout(done, 25))
  }

  #over(s, event) {
    if (s.over) return
    s.over = event
    clearTimeout(s.patience)
    clearTimeout(s.later)
    clearTimeout(s.last)
    if (this.#all.get(s.key) === s) this.#all.delete(s.key)
    if (event.type === 'error')
      try {
        s.pty.kill()
      } catch {}
    const v = s.viewer
    s.viewer = undefined
    // What it finished with may still be on its way through the screen.
    s.term.write('', () => {
      if (v?.held || v?.lost) {
        const picture = (v.lost ? '\x1bc' : '') + this.#picture(s)
        if (picture) v.send({ type: 'data', data: picture })
      }
      v?.send(event)
      s.reports.rest(true)
      clearTimeout(s.news)
      const sum = this.#sum(s)
      // One that ends as soon as it has begun has mostly said why, and only its screen has that.
      if (!sum.used && !sum.say && !s.ending && Date.now() - s.born < 15000)
        sum.say = tail(s.term, 6).slice(-400) || undefined
      this.emit('change', sum)
      s.term.dispose()
    })
  }
  #sum(s) {
    return {
      target: s.target,
      alive: !s.over,
      ...(s.over?.type === 'exit' ? { exitCode: s.over.exitCode } : {}),
      ...(s.over && s.ending ? { stopped: true } : {}),
      used: !!(s.worked || (!s.spoke && s.entered)),
      worked: !!s.worked,
      heading: s.heading,
      ...s.reports.sum()
    }
  }
  #changed(s) {
    if (s.waiting.length) this.#deliver(s)
    if (s.news || s.over || s.ending) return
    // Programs often send a state and its title one after the other.
    s.news = setTimeout(() => {
      s.news = undefined
      const sum = this.#sum(s)
      const told = JSON.stringify(sum)
      if (s.told === told || s.over || s.ending) return
      s.told = told
      this.emit('change', sum)
    }, 60)
  }
}

module.exports = { Sessions, windowsPty }
