import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronLeft, Ellipsis } from 'lucide-react'
import { Terminal, type IWindowsPty } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { Along, doing, post, RequestError, wayBack } from '@aibo/client'
import { tr } from '@aibo/words'
import theme from '../../desktop/native/terminal-theme.json'
import { failure, updated, useHost, useLatest, type Page, type Session as SessionData } from './host'
import { AgentIcon } from './work'

type Scene =
  | { type: 'ready'; windowsPty?: IWindowsPty }
  | { type: 'data'; data: string }
  | { type: 'exit'; exitCode?: number }
  | { type: 'moved' | 'stopped' | 'error' }
type State = Scene['type'] | 'opening'
const ended: Partial<Record<State, string>> = {
  moved: tr('Being viewed on the PC'),
  stopped: tr('Connection lost'),
  error: tr("Couldn't open the session"),
  exit: tr("It's finished")
}
const keys = [
  ['Esc', '\x1b'],
  ['Tab', '\t'],
  ['⇧Tab', '\x1b[Z', 'Shift Tab'],
  ['↑', '\x1b[A', tr('Up')],
  ['↓', '\x1b[B', tr('Down')],
  ['←', '\x1b[D', tr('Left')],
  ['→', '\x1b[C', tr('Right')],
  ['⏎', '\r', 'Enter'],
  ['Ctrl C', '\x03', tr('Ctrl C, stop')]
] as const
// What answers a question in every program: a number, or the choice that is moved to.
const answers = [
  ['1', '1'],
  ['2', '2'],
  ['3', '3'],
  ...keys.filter(([face]) => '↑↓⏎'.includes(face))
] as const
const sizeKey = 'aibo:terminal-size'

/** A session of the PC in the hand. What runs keeps running there. */
export default function Session({ page }: { page: Extract<Page, { at: 'session' }> }) {
  const { client, root, sessions, back, go, say, notify, run, character } = useHost()
  const { id, project } = page
  const known = sessions.data?.find((s) => s.id === id)
  const box = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(undefined)
  const line = useRef<WebSocket>(undefined)
  const [state, set] = useState<State>('opening')
  const [turn, open] = useState(0)
  const [menu, show] = useState(false)
  const [text, write] = useState('')
  const [naming, rename] = useState(false)
  const [bringing, setBringing] = useState(false)
  const current = useLatest(state)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const box = field.current!
    box.style.height = 'auto'
    box.style.height = Math.min(box.scrollHeight, 110) + 'px'
  }, [text])
  const send = (touch: object) => {
    if (line.current?.readyState !== WebSocket.OPEN) return false
    line.current.send(JSON.stringify(touch))
    return true
  }

  useEffect(() => {
    const element = box.current!
    const t = new Terminal({
      allowProposedApi: true,
      scrollback: 6000,
      fontFamily: 'ui-monospace, Menlo, "Cascadia Mono", "Malgun Gothic", monospace',
      fontSize: Number(localStorage.getItem(sizeKey)) || 12,
      lineHeight: 1.2,
      cursorStyle: 'bar',
      minimumContrastRatio: 4.5,
      logLevel: 'off',
      // Words are typed in the field below, which knows the phone's own keyboard.
      disableStdin: false,
      overviewRuler: { width: 6 },
      theme: { ...theme, background: '#0f0f14', overviewRulerBorder: '#0f0f14' }
    })
    term.current = t
    const fit = new FitAddon()
    t.loadAddon(fit)
    t.loadAddon(new Unicode11Addon())
    t.unicode.activeVersion = '11'
    t.loadAddon(new WebLinksAddon((_, url) => void window.open(url, '_blank', 'noopener,noreferrer')))
    t.open(element)
    t.textarea?.setAttribute('inputmode', 'none')
    t.textarea?.setAttribute('tabindex', '-1')
    t.textarea?.setAttribute('aria-hidden', 'true')
    if (t.textarea) t.textarea.disabled = true
    // The session answers what a program asks its terminal. A second answer would be typed in.
    const silent = () => true
    for (const code of [8, 52]) t.parser.registerOscHandler(code, silent)
    for (const mark of [
      { final: 'c' },
      { prefix: '>', final: 'c' },
      { prefix: '=', final: 'c' },
      { final: 'n' },
      { prefix: '?', final: 'n' },
      { intermediates: '$', final: 'p' },
      { prefix: '?', intermediates: '$', final: 'p' }
    ])
      t.parser.registerCsiHandler(mark, silent)
    t.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, silent)
    t.parser.registerOscHandler(7501, silent)
    for (const code of [4, 10, 11, 12])
      t.parser.registerOscHandler(code, (data) => data.split(';').includes('?'))
    t.onData((data) => {
      for (let i = 0; i < data.length; i += 30000) send({ write: data.slice(i, i + 30000) })
    })
    t.onResize(({ cols, rows }) => send({ size: { cols, rows } }))
    let gone = false
    let frame = 0
    let socket: WebSocket | undefined
    function connect() {
      const query = new URLSearchParams({
        cols: String(Math.max(20, t.cols)),
        rows: String(Math.max(5, t.rows)),
        ...(project ? { project } : {})
      })
      const address = new URL(
        root + '/sessions/' + encodeURIComponent(id) + '/live?' + query,
        location.href
      )
      address.protocol = address.protocol.replace('http', 'ws')
      socket = line.current = new WebSocket(address)
      set('opening')
      let over = false
      socket.onmessage = ({ data }) => {
        const scene = JSON.parse(String(data)) as Scene
        if (gone) return
        if (scene.type === 'data')
          return t.write(scene.data, () => gone || send({ ack: scene.data.length }))
        if (scene.type === 'ready') {
          t.reset()
          if (scene.windowsPty) t.options.windowsPty = scene.windowsPty
        } else over = true
        set(scene.type)
      }
      socket.onclose = () => gone || over || set('stopped')
    }
    // The keyboard only covers the lower part. If it changed the number of rows, the program would
    // draw itself anew each time. What is around the cursor moves up instead.
    const page = document.documentElement
    let full = 0
    const lift = () => {
      const room = element.parentElement!.clientHeight
      const row = element.querySelector('.xterm-screen')!.clientHeight / t.rows
      const end = Math.min(full, (t.buffer.active.cursorY + 3) * row)
      const up = full ? Math.max(0, end - room) : 0
      element.style.transform = up ? `translateY(${-up}px)` : ''
    }
    const adjust = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (gone || !element.clientWidth || element.parentElement!.clientHeight < 40) return
        const typing = page.hasAttribute('data-typing')
        if (typing && !full) full = element.clientHeight + before
        if (!typing) full = 0
        element.style.height = full ? full + 'px' : ''
        lift()
        if (full) return
        before = 0
        fit.fit()
        if (!socket) connect()
      })
    }
    // The room there was before the keyboard came.
    let before = 0
    let tall = 0
    const observer = new ResizeObserver(([entry]) => {
      const height = entry!.contentRect.height
      if (page.hasAttribute('data-typing') && !full) before = Math.max(0, tall - height)
      else if (!page.hasAttribute('data-typing')) tall = height
      adjust()
    })
    observer.observe(element.parentElement!)
    t.onCursorMove(() => full && lift())
    const stopTouch = scrollable(element, t, (by) => {
      const size = Math.max(8, Math.min(20, (t.options.fontSize ?? 12) + by))
      if (size === t.options.fontSize) return
      t.options.fontSize = size
      localStorage.setItem(sizeKey, String(size))
      fit.fit()
    })
    return () => {
      gone = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      stopTouch()
      socket?.close()
      t.dispose()
      line.current = term.current = undefined
    }
  }, [root, id, project, turn])
  // The phone closes the line when it is put away.
  useEffect(() => {
    const back = () => {
      if (!document.hidden && current.current === 'stopped') open((n) => n + 1)
    }
    if (state === 'stopped') back()
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [state, current])
  // What was looked at is no news.
  const finished = known?.state === 'done' || known?.state === 'error'
  useEffect(() => {
    if (state === 'ready' && finished && !document.hidden) send({ seen: true })
  }, [state, finished])

  function type(what: string) {
    const t = term.current
    if (!t || state !== 'ready') return
    t.scrollToBottom()
    // Arrow keys look different to a program that asked for it.
    const arrow = /^\x1b\[([ABCD])$/.exec(what)
    send({ write: arrow && t.modes.applicationCursorKeysMode ? '\x1bO' + arrow[1] : what })
  }
  function submit() {
    const t = term.current
    if (!t || state !== 'ready') return
    if (!text) return type('\r')
    t.scrollToBottom()
    t.paste(text)
    // Programs take what comes with a paste for a part of it.
    setTimeout(() => send({ write: '\r' }), 80)
    write('')
  }
  function copy() {
    show(false)
    const buffer = term.current?.buffer.active
    if (!buffer) return
    const lines: string[] = []
    for (let i = Math.max(0, buffer.length - 2000); i < buffer.length; i++) {
      const row = buffer.getLine(i)
      const words = row?.translateToString(true) ?? ''
      if (row?.isWrapped && lines.length) lines[lines.length - 1] += words
      else lines.push(words)
    }
    navigator.clipboard.writeText(lines.join('\n').trim()).then(
      () => notify(tr('Copied the text on the screen.')),
      () => notify(tr("Couldn't copy it."))
    )
  }
  function end() {
    show(false)
    void run(() => client.request(root + '/sessions/' + id + '/end', post({}))).then((done) => {
      sessions.reload()
      if (done) back()
    })
  }
  const title = known?.title ?? page.title ?? tr('Terminal')
  async function bring(session: SessionData) {
    const path = root + '/sessions/' + encodeURIComponent(session.id) + '/bring'
    setBringing(true)
    try {
      const { files, merge } = await client.request<{ files: string[]; merge?: string }>(path, post({}))
      if (!files.length) return notify(tr('There is nothing to bring into the project.'))
      notify(
        tr('{count} {count/file is/files are} in the project now.', { count: files.length }),
        wayBack(
          () => client.request(path + '?merge=' + merge, { method: 'DELETE' }),
          notify,
          failure,
          sessions.reload
        )
      )
    } catch (error) {
      // What is in the way in the project, Aibo can settle, as long as it is nothing of the person's.
      const inTheWay = error instanceof RequestError && error.code.startsWith('merge_') && !error.theirs
      const leave = () => {
        const asked = tr(
          'Bring the work of the session “{title}” into the project and settle what is in the way.',
          { title }
        )
        go('aibo')
        say(asked, { label: title }, session.projectId)
      }
      const name = character?.manifest.displayName ?? tr('Aibo')
      if (inTheWay) notify(failure(error), leave, tr('Give it to {name}', { name }))
      else notify(failure(error))
    } finally {
      setBringing(false)
      sessions.reload()
    }
  }
  // A plain terminal that came to its end is gone. An agent takes up its conversation again.
  const gone = state === 'exit' && (!known || known.agent === 'shell')
  const word = known && doing(known)
  const over = ended[state]
  const asking = known?.state === 'blocked'
  return (
    <section className="terminal" aria-label={title} data-own-touch="">
      <header>
        <button className="icon" aria-label={tr('Back')} onClick={back}>
          <ChevronLeft />
        </button>
        {known && <AgentIcon agent={known.agent} />}
        {naming ? (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              e.currentTarget.querySelector('input')!.blur()
            }}
          >
            <input
              aria-label={tr('Session name')}
              defaultValue={title}
              maxLength={200}
              autoFocus
              enterKeyHint="done"
              onFocus={(e) => e.target.select()}
              onBlur={(e) => {
                rename(false)
                const name = e.target.value.trim()
                if (name && name !== title)
                  void run(() =>
                    client.request(root + '/sessions/' + id, updated('PATCH', { name }))
                  ).then(sessions.reload)
              }}
            />
          </form>
        ) : (
          <h1>{title}</h1>
        )}
        {word && <em data-state={known.state}>{word}</em>}
        {known && <Along id={id} project={known.projectId} session />}
        <button
          className="icon"
          aria-label={tr('Session menu')}
          aria-expanded={menu}
          onClick={() => show(!menu)}
        >
          <Ellipsis />
        </button>
        {menu && (
          <>
            <button className="scrim" aria-label={tr('Close menu')} onClick={() => show(false)} />
            <div className="popup" role="menu">
              <button role="menuitem" onClick={copy}>
                {tr('Copy screen text')}
              </button>
              {known && (
                <button
                  role="menuitem"
                  onClick={() => {
                    show(false)
                    rename(true)
                  }}
                >
                  {tr('Rename')}
                </button>
              )}
              {(known?.alive || state === 'ready') && (
                <button role="menuitem" className="bad" onClick={end}>
                  {tr('End')}
                </button>
              )}
            </div>
          </>
        )}
      </header>
      {/* It is there from the start, so that the screen keeps its size when the work is done. */}
      {(known?.issue || known?.copy) && (
        <div className="about">
          {known.issue && (
            <button
              className="soft key"
              onClick={() => go('issues', { at: 'issue', id: known.issue!.id })}
            >
              {known.issue.key}
            </button>
          )}
          {known.copy?.waits && !(known.alive && known.state === 'working') && (
            <button className="main" disabled={bringing} onClick={() => void bring(known)}>
              {tr('Bring into the project')}
            </button>
          )}
        </div>
      )}
      <div className="screen">
        <div ref={box} />
        {state === 'opening' && <div className="waiting" role="status" aria-label={tr('Opening')} />}
        {over && (
          <div className="over">
            <span role="status">{over}</span>
            <button className="soft" onClick={() => (gone ? back() : open((n) => n + 1))}>
              {gone
                ? tr('Close')
                : state === 'moved'
                  ? tr('View here')
                  : state === 'exit'
                    ? tr('Continue here')
                    : tr('Reconnect')}
            </button>
          </div>
        )}
      </div>
      <div className="keys" role="toolbar" aria-label={tr('Keys')} data-scroll="">
        {asking &&
          answers.map(([face, code, label]) => (
            <button key={face} className="answer" aria-label={label} onClick={() => type(code)}>
              {face}
            </button>
          ))}
        {keys
          .filter(([face]) => !asking || !answers.some((a) => a[0] === face))
          .map(([face, code, label]) => (
            <button key={face} aria-label={label} onClick={() => type(code)}>
              {face}
            </button>
          ))}
      </div>
      <form
        className="type"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <textarea
          rows={1}
          value={text}
          aria-label={tr('Type into the session')}
          placeholder={tr('Enter§code')}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="send"
          disabled={state !== 'ready'}
          ref={field}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            submit()
          }}
        />
        <button
          className="round send"
          aria-label={text ? tr('Send') : 'Enter'}
          disabled={state !== 'ready'}
        >
          <ArrowUp />
        </button>
      </form>
    </section>
  )
}

/** One finger moves through what was printed, with momentum. Two change the size of the letters. */
function scrollable(element: HTMLElement, term: Terminal, resize: (by: number) => void) {
  let last: { y: number; at: number } | undefined
  let rest = 0
  let speed = 0
  let frame = 0
  let apart = 0
  const height = () => element.querySelector('.xterm-screen')!.clientHeight / term.rows || 16
  function move(px: number) {
    rest += px / height()
    const lines = Math.trunc(rest)
    if (!lines) return
    rest -= lines
    if (term.buffer.active.type === 'normal') return term.scrollLines(lines)
    // A program that fills the screen scrolls by itself, as with the wheel of a mouse.
    const { left, top, width, height: h } = element.getBoundingClientRect()
    element.querySelector('.xterm-screen')!.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: lines,
        deltaMode: 1,
        clientX: left + width / 2,
        clientY: top + h / 2,
        bubbles: true,
        cancelable: true
      })
    )
  }
  const spread = (e: TouchEvent) =>
    Math.hypot(
      e.touches[0]!.clientX - e.touches[1]!.clientX,
      e.touches[0]!.clientY - e.touches[1]!.clientY
    )
  const start = (e: TouchEvent) => {
    cancelAnimationFrame(frame)
    speed = rest = 0
    last = e.touches.length === 1 ? { y: e.touches[0]!.clientY, at: e.timeStamp } : undefined
    apart = e.touches.length === 2 ? spread(e) : 0
  }
  const drag = (e: TouchEvent) => {
    if (e.cancelable) e.preventDefault()
    if (apart && e.touches.length === 2) {
      const now = spread(e)
      const steps = Math.trunc((now - apart) / 26)
      if (steps) {
        resize(steps)
        apart = now
      }
      return
    }
    if (!last) return
    const y = e.touches[0]!.clientY
    const time = Math.max(1, e.timeStamp - last.at)
    speed = speed * 0.6 + ((last.y - y) / time) * 0.4
    move(last.y - y)
    last = { y, at: e.timeStamp }
  }
  const end = (e: TouchEvent) => {
    if (!last || e.touches.length) return
    if (e.timeStamp - last.at > 80) speed = 0
    last = undefined
    let before = performance.now()
    const glide = (now: number) => {
      const time = Math.min(40, now - before)
      before = now
      speed *= Math.exp(-time / 325)
      if (Math.abs(speed) < 0.02) return
      move(speed * time)
      frame = requestAnimationFrame(glide)
    }
    frame = requestAnimationFrame(glide)
  }
  element.addEventListener('touchstart', start, { passive: true })
  element.addEventListener('touchmove', drag, { passive: false })
  element.addEventListener('touchend', end)
  element.addEventListener('touchcancel', end)
  return () => {
    cancelAnimationFrame(frame)
    element.removeEventListener('touchstart', start)
    element.removeEventListener('touchmove', drag)
    element.removeEventListener('touchend', end)
    element.removeEventListener('touchcancel', end)
  }
}
