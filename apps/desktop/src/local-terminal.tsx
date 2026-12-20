import { useLayoutEffect, useRef, useState } from 'react'
import type { Tab } from '@aibo/protocol'
import { Terminal, type IWindowsPty } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import './local-terminal.css'

type Props = { tab: Tab; active: boolean; p: string; areaId: string; autoStart: boolean }
type Target = { projectId: string; areaId: string; tabId: string }
type Status =
  | { type: 'idle' | 'opening' | 'error' | 'busy' | 'stopped' }
  | { type: 'ready'; windowsPty?: IWindowsPty }
  | { type: 'exit'; exitCode?: number; signal?: number }
type Message = Status | { type: 'data'; data: string }
type Session = {
  write(text: string): void
  resize(cols: number, rows: number): void
  ack(count: number): void
  close(): void
}
declare global {
  interface Window {
    aiboTerminal?: {
      open(target: Target, cols: number, rows: number, receive: (event: Message) => void): Session
    }
  }
}

function description(state: Status) {
  switch (state.type) {
    case 'idle':
      return '탭을 복원했어요. 실행하면 새 프로세스가 시작돼요.'
    case 'opening':
      return '터미널을 여는 중이에요.'
    case 'busy':
      return '다른 창에서 실행 중이에요. 그 창에서 프로세스를 종료한 뒤 다시 시도하세요.'
    case 'error':
      return '터미널을 열거나 연결을 유지할 수 없어요. 작업 폴더와 실행 프로그램을 확인하세요.'
    case 'stopped':
      return '연결을 종료했어요.'
    case 'exit':
      if (state.signal) return '프로세스가 신호 ' + state.signal + '을 받고 종료됐어요.'
      return (
        '프로세스가 종료됐어요.' + (state.exitCode == null ? '' : ' (종료 코드 ' + state.exitCode + ')')
      )
  }
}

export function LocalTerminal(props: Props) {
  return <Pane key={JSON.stringify([props.p, props.areaId, props.tab.id])} {...props} />
}

// Undo reinserts the original tab. A late save of the new tab can still set
// autoStart after Undo, but only its first mounted pane may use that launch.
const mountedTabs = new WeakSet<Tab>()

function Pane({ tab, p, areaId, active, autoStart }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const action = useRef<HTMLButtonElement>(null)
  const terminal = useRef<Terminal | null>(null)
  const [restored] = useState(() => mountedTabs.has(tab))
  const launch = autoStart && !restored
  const [run, setRun] = useState(0)
  const [status, setStatus] = useState<Status>({ type: 'idle' })
  // Destroy the in-memory scrollback on logout, including in other open windows.
  const attempt = status.type === 'stopped' ? 0 : run
  const tabId = tab.id
  const bridge = window.aiboTerminal

  function start() {
    setStatus({ type: 'opening' })
    setRun(run + 1)
  }

  // A restored tab stays dormant. Visibility changes never own the PTY lifetime.
  useLayoutEffect(() => {
    mountedTabs.add(tab)
    if (!active) {
      terminal.current?.blur()
      return
    }
    if (!run && launch && bridge) start()
    else if (action.current) action.current.focus({ preventScroll: true })
    else terminal.current?.focus()
  }, [active, launch])

  useLayoutEffect(() => {
    if (!attempt || !bridge) return
    const element = host.current!
    const term = new Terminal({
      scrollback: 10000,
      fontFamily: 'Consolas, "D2Coding", "DejaVu Sans Mono", monospace',
      fontSize: 14,
      lineHeight: 1.2,
      cursorBlink: true,
      logLevel: 'off',
      theme: {
        background: '#0e1118',
        foreground: '#e7eaf3',
        cursor: '#b5beff',
        selectionBackground: '#384679'
      },
      disableStdin: true
    })
    terminal.current = term
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(element)
    term.textarea?.setAttribute('aria-label', '터미널 입력')
    // Consume hyperlink and clipboard control sequences without invoking any host actions.
    for (const code of [8, 52]) term.parser.registerOscHandler(code, () => true)
    // xterm 6 finalizes composition in a timer. An immediate Enter can read the old
    // composition range and lose the last syllable. Preserve the commit order.
    let committing = false
    let disposed = false
    term.textarea?.addEventListener('compositionend', () => {
      committing = true
      setTimeout(() => {
        committing = false
      }, 0)
    })
    term.attachCustomKeyEventHandler((e) => {
      if (
        committing &&
        e.type === 'keydown' &&
        e.key === 'Enter' &&
        !e.isComposing &&
        e.keyCode !== 229
      ) {
        e.preventDefault()
        setTimeout(() => {
          if (!disposed && element.contains(document.activeElement)) term.input('\r', true)
        }, 0)
        return false
      }
      if (e.isComposing || e.keyCode === 229 || !(e.ctrlKey || e.metaKey) || e.altKey) return true
      const key = e.key.toLowerCase()
      if (key === 'c' && e.shiftKey && term.hasSelection()) {
        if (e.type === 'keydown') document.execCommand('copy')
        return false
      }
      // Let paste use xterm's bracketed paste handler and keep desktop tab shortcuts.
      return !['v', 'tab', 't', 'w', 'k', 'n'].includes(key) && !/^[1-9]$/.test(key)
    })
    let session: Session | undefined
    let connected = false
    term.onData((text) => {
      if (!connected || !session) return
      // Bound IPC messages without splitting a surrogate pair during a large paste.
      for (let i = 0; i < text.length;) {
        let end = Math.min(i + 65536, text.length)
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--
        session.write(text.slice(i, end))
        i = end
      }
    })
    term.onResize(({ cols, rows }) => session?.resize(cols, rows))
    function receive(event: Message) {
      if (disposed) return
      if (event.type === 'data') {
        term.write(event.data, () => {
          if (!disposed) session?.ack(event.data.length)
        })
        return
      }
      connected = event.type === 'ready'
      term.options.disableStdin = !connected
      if (event.type === 'ready' && event.windowsPty) term.options.windowsPty = event.windowsPty
      setStatus(event)
    }

    // Fit only visible panes. Deferral also cancels React's development setup/cleanup probe.
    let frame = 0
    let attempted = false
    function schedule() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (disposed || !element.clientWidth || !element.clientHeight || element.closest('[hidden]'))
          return
        fit.fit()
        if (attempted) return
        attempted = true
        try {
          session = bridge!.open({ projectId: p, areaId, tabId }, term.cols, term.rows, receive)
          term.focus()
        } catch {
          receive({ type: 'error' })
        }
      })
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(element)
    schedule()
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      session?.close()
      term.dispose()
      terminal.current = null
    }
  }, [attempt, bridge, p, areaId, tabId])

  useLayoutEffect(() => {
    if (active && action.current && document.activeElement === terminal.current?.textarea)
      action.current.focus({ preventScroll: true })
  }, [status, active])

  return (
    <section className="d-local-terminal" aria-label={tab.title} hidden={!active}>
      {status.type !== 'ready' && (
        <div className="d-local-terminal-status">
          <span role="status">
            {bridge ? description(status) : '로컬 데스크톱에서 터미널을 열어 주세요.'}
          </span>
          {bridge && status.type !== 'opening' && (
            <button type="button" className="d-primary" ref={action} onClick={start}>
              {status.type === 'idle' ? '실행' : status.type === 'exit' ? '다시 실행' : '다시 시도'}
            </button>
          )}
        </div>
      )}
      <div className="d-local-terminal-screen" ref={host} />
    </section>
  )
}
