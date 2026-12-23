import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ChevronLeft, Ellipsis } from 'lucide-react'
import { Terminal, type IWindowsPty } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { doing, post } from '@aibo/client'
import theme from '../../desktop/native/terminal-theme.json'
import { updated, useHost, useLatest, type Page } from './host'
import { AgentIcon } from './work'

type Scene =
  | { type: 'ready'; windowsPty?: IWindowsPty }
  | { type: 'data'; data: string }
  | { type: 'exit'; exitCode?: number }
  | { type: 'moved' | 'stopped' | 'error' }
type State = Scene['type'] | 'opening'
const ended: Partial<Record<State, string>> = {
  moved: 'PC에서 보고 있어요',
  stopped: '연결이 끊겼어요',
  error: '세션을 열지 못했어요',
  exit: '끝났어요'
}
const keys = [
  ['Esc', '\x1b'],
  ['Tab', '\t'],
  ['⇧Tab', '\x1b[Z', 'Shift Tab'],
  ['↑', '\x1b[A', '위로'],
  ['↓', '\x1b[B', '아래로'],
  ['←', '\x1b[D', '왼쪽으로'],
  ['→', '\x1b[C', '오른쪽으로'],
  ['⏎', '\r', 'Enter'],
  ['Ctrl C', '\x03', 'Ctrl C, 멈추기']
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
  const { client, root, sessions, back, notify, run } = useHost()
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
      () => notify('화면의 글을 복사했어요.'),
      () => notify('복사하지 못했어요.')
    )
  }
  function end() {
    show(false)
    void run(() => client.request(root + '/sessions/' + id + '/end', post({}))).then((done) => {
      sessions.reload()
      if (done) back()
    })
  }
  const title = known?.title ?? page.title ?? '터미널'
  // A plain terminal that came to its end is gone. An agent takes up its conversation again.
  const gone = state === 'exit' && (!known || known.agent === 'shell')
  const word = known && doing(known)
  const over = ended[state]
  const asking = known?.state === 'blocked'
  return (
    <section className="terminal" aria-label={title} data-own-touch="">
      <header>
        <button className="icon" aria-label="뒤로" onClick={back}>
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
              aria-label="세션 이름"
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
        <button className="icon" aria-label="세션 메뉴" aria-expanded={menu} onClick={() => show(!menu)}>
          <Ellipsis />
        </button>
        {menu && (
          <>
            <button className="scrim" aria-label="메뉴 닫기" onClick={() => show(false)} />
            <div className="popup" role="menu">
              <button role="menuitem" onClick={copy}>
                화면 글 복사
              </button>
              {known && (
                <button
                  role="menuitem"
                  onClick={() => {
                    show(false)
                    rename(true)
                  }}
                >
                  이름 바꾸기
                </button>
              )}
              {(known?.alive || state === 'ready') && (
                <button role="menuitem" className="bad" onClick={end}>
                  끝내기
                </button>
              )}
            </div>
          </>
        )}
      </header>
      <div className="screen">
        <div ref={box} />
        {state === 'opening' && <div className="waiting" role="status" aria-label="여는 중" />}
        {over && (
          <div className="over">
            <span role="status">{over}</span>
            <button className="soft" onClick={() => (gone ? back() : open((n) => n + 1))}>
              {gone
                ? '닫기'
                : state === 'moved'
                  ? '여기서 보기'
                  : state === 'exit'
                    ? '이어서 열기'
                    : '다시 연결'}
            </button>
          </div>
        )}
      </div>
      <div className="keys" role="toolbar" aria-label="키" data-scroll="">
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
          aria-label="세션에 입력"
          placeholder="입력"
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
          aria-label={text ? '보내기' : 'Enter'}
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
