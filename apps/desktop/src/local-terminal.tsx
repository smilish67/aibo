import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Tab } from '@aibo/protocol'
import { Terminal, type IWindowsPty } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import '@xterm/xterm/css/xterm.css'
import { Along } from '@aibo/client'
import { tr } from '@aibo/words'
import { FindBar } from './find-bar'
import theme from '../native/terminal-theme.json'
import { useSession } from './sessions'
import './local-terminal.css'

type Props = {
  tab: Tab
  active: boolean
  p: string
  areaId: string
  openLink: (url: string) => void
  /** On the canvas, at its zoom. The keyboard only goes in once someone does. */
  card?: { entered: boolean; scale: number }
}
type Target = { projectId: string; areaId: string; tabId: string }
type Status =
  | { type: 'opening' | 'error' | 'moved' | 'stopped' }
  | { type: 'ready'; windowsPty?: IWindowsPty }
  | { type: 'exit'; exitCode?: number; signal?: number }
type Message = Status | { type: 'data'; data: string } | { type: 'paste'; text: string }
type Session = {
  write(text: string): void
  resize(cols: number, rows: number): void
  ack(count: number): void
  paste?(): void
  seen?(): void
  close(): void
}
declare global {
  interface Window {
    aiboTerminal?: {
      open(target: Target, cols: number, rows: number, receive: (event: Message) => void): Session
      /** `open` names a session to show, after a click on a notification of the computer. */
      watch?(changed: (open?: string) => void): () => void
    }
  }
}
const ended: Record<Exclude<Status['type'], 'ready' | 'opening'>, string> = {
  moved: tr('Being viewed somewhere else'),
  error: tr("Couldn't open the terminal"),
  stopped: tr('Connection lost'),
  exit: tr("It's finished")
}
const colours = {
  ...theme,
  overviewRulerBorder: theme.background,
  scrollbarSliderBackground: '#ffffff1f',
  scrollbarSliderHoverBackground: '#ffffff38',
  scrollbarSliderActiveBackground: '#ffffff4d'
}
const sizeKey = 'aibo-terminal-size'

/** Words meant for Aibo must never land in a shell that just opened. */
const talking = () => !!document.activeElement?.closest('[data-aibo-composer]')

export function LocalTerminal(props: Props) {
  return <Pane key={JSON.stringify([props.p, props.areaId, props.tab.id])} {...props} />
}

function Pane({ tab, p, areaId, active, openLink, card }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const terminal = useRef<Terminal | null>(null)
  const search = useRef<SearchAddon | null>(null)
  // A shell starts when its tab is first looked at, like any terminal app.
  const [run, start] = useState(0)
  const [status, setStatus] = useState<Status>({ type: 'opening' })
  const [finding, find] = useState<string>()
  const [count, tally] = useState<{ at: number; of: number }>()
  const bond = useRef<Session>(undefined)
  const work = useSession(tab.id)
  const link = useRef(openLink)
  link.current = openLink
  const tabId = tab.id
  const bridge = window.aiboTerminal
  const place = useRef(card)
  place.current = card
  const refit = useRef(() => {})
  const typing = card ? card.entered : true

  // One place shows a session at a time. Coming back to this one brings it here again, and so
  // does putting the phone away.
  const lent = status.type === 'moved' && !!work?.phone
  const lending = useRef(false)
  useLayoutEffect(() => {
    if (active && (!run || status.type === 'moved')) start(run + 1)
  }, [active])
  useLayoutEffect(() => {
    if (lending.current && !lent && active && status.type === 'moved') start(run + 1)
    lending.current = lent
  }, [lent, active, status.type])
  useLayoutEffect(() => {
    if (!active || !typing) terminal.current?.blur()
    else if (run && !talking()) terminal.current?.focus()
  }, [active, typing])
  useLayoutEffect(() => refit.current(), [card?.scale])

  // Looking at what an agent finished with is what makes it old news.
  const fresh = active && typing && work?.state === 'done'
  useEffect(() => {
    if (!fresh) return
    const look = () => document.hasFocus() && bond.current?.seen?.()
    look()
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [fresh, status.type])

  useLayoutEffect(() => {
    if (!run || !bridge) return
    setStatus({ type: 'opening' })
    const element = host.current!
    const size = Number(localStorage.getItem(sizeKey)) || 13
    const term = new Terminal({
      allowProposedApi: true,
      scrollback: 20000,
      fontFamily:
        '"Cascadia Mono", "JetBrains Mono", Consolas, "D2Coding", "DejaVu Sans Mono", "Malgun Gothic", monospace',
      fontSize: size * (place.current?.scale ?? 1),
      lineHeight: 1.25,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorWidth: 2,
      minimumContrastRatio: 3,
      rescaleOverlappingGlyphs: true,
      rightClickSelectsWord: false,
      logLevel: 'off',
      // This is the width of the scroll bar.
      overviewRuler: { width: 10 },
      theme: colours
    })
    terminal.current = term
    const fit = new FitAddon()
    const seek = (search.current = new SearchAddon())
    term.loadAddon(fit)
    term.loadAddon(seek)
    term.loadAddon(new Unicode11Addon())
    term.unicode.activeVersion = '11'
    term.loadAddon(
      new WebLinksAddon((event, url) => (event.ctrlKey || event.metaKey) && link.current(url))
    )
    seek.onDidChangeResults(({ resultIndex, resultCount }) =>
      tally({ at: resultIndex + 1, of: resultCount })
    )
    term.open(element)
    try {
      // Only a few of these can exist at once, and a canvas can hold many terminals.
      if (!place.current) {
        const gl = new WebglAddon()
        gl.onContextLoss(() => gl.dispose())
        term.loadAddon(gl)
      }
    } catch {
      // The DOM renderer shows the same text without a GPU.
    }
    term.textarea?.setAttribute('aria-label', tr('Terminal input'))
    // Programs may not write to the clipboard or create links behind the text.
    for (const code of [8, 52]) term.parser.registerOscHandler(code, () => true)
    // What a program asks its terminal is answered where the session lives, so
    // the answer also comes when no tab shows it. A second one would be typed in.
    const silent = () => true
    for (const id of [
      { final: 'c' },
      { prefix: '>', final: 'c' },
      { prefix: '=', final: 'c' },
      { final: 'n' },
      { prefix: '?', final: 'n' },
      { intermediates: '$', final: 'p' },
      { prefix: '?', intermediates: '$', final: 'p' }
    ])
      term.parser.registerCsiHandler(id, silent)
    term.parser.registerDcsHandler({ intermediates: '$', final: 'q' }, silent)
    term.parser.registerOscHandler(7501, silent)
    for (const code of [4, 10, 11, 12])
      term.parser.registerOscHandler(code, (data) => data.split(';').includes('?'))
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
    const resize = (change: number) => {
      const size = change ? Math.max(9, Math.min(26, (term.options.fontSize ?? 13) + change)) : 13
      term.options.fontSize = size
      localStorage.setItem(sizeKey, String(size))
      fit.fit()
    }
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
      const down = e.type === 'keydown'
      // Ctrl+C copies a selection and interrupts otherwise, as Windows Terminal does.
      if (key === 'c' && term.hasSelection()) {
        if (down) {
          document.execCommand('copy')
          term.clearSelection()
          e.preventDefault()
        }
        return false
      }
      if (key === 'f') {
        if (down) {
          e.preventDefault()
          find((q) => q ?? term.getSelection().split('\n')[0] ?? '')
        }
        return false
      }
      if (['=', '+', '-', '0'].includes(key)) {
        if (down && !place.current) {
          e.preventDefault()
          resize(key === '-' ? -1 : key === '0' ? 0 : 1)
        }
        return false
      }
      // Let paste use xterm's bracketed paste handler and keep desktop tab shortcuts.
      return !['v', 'tab', 't', 'w', 'k', 'n'].includes(key) && !/^[1-9]$/.test(key)
    })
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey || place.current) return
      e.preventDefault()
      e.stopPropagation()
      resize(e.deltaY < 0 ? 1 : -1)
    }
    const context = (e: MouseEvent) => {
      e.preventDefault()
      if (term.hasSelection()) {
        document.execCommand('copy')
        term.clearSelection()
      } else session?.paste?.()
    }
    element.addEventListener('wheel', wheel, { capture: true, passive: false })
    element.addEventListener('contextmenu', context)
    let session: Session | undefined
    let connected = false
    // What someone types while the program is still starting is not lost.
    let early = ''
    term.onData((text) => {
      if (!connected || !session) {
        early = (early + text).slice(0, 4096)
        return
      }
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
      if (event.type === 'paste') {
        term.paste(event.text)
        return
      }
      connected = event.type === 'ready'
      term.options.disableStdin = !connected && event.type !== 'opening'
      if (connected && early) session?.write(early)
      early = ''
      if (event.type === 'ready' && event.windowsPty) term.options.windowsPty = event.windowsPty
      if (event.type === 'stopped') term.clear()
      setStatus(event)
    }

    // Zooming the canvas makes the text larger or smaller. It must not change the rows and
    // columns, or every program in there would draw itself anew.
    let room: { w: number; h: number } | undefined
    function adjust() {
      const scale = place.current?.scale
      if (!scale) return fit.fit()
      const now = { w: element.clientWidth / scale, h: element.clientHeight / scale }
      term.options.fontSize = size * scale
      const rounding = 2 + 2 / scale
      if (!room || Math.abs(room.w - now.w) > rounding || Math.abs(room.h - now.h) > rounding) {
        room = now
        return fit.fit()
      }
      for (let i = 0; i < 12; i++) {
        const most = fit.proposeDimensions()
        if (!most || (most.cols >= term.cols && most.rows >= term.rows)) return
        term.options.fontSize! *= 0.98
      }
    }
    refit.current = () => element.clientWidth && !element.closest('[hidden]') && adjust()

    // Fit only visible panes. Deferral also cancels React's development setup/cleanup probe.
    let frame = 0
    let attempted = false
    function schedule() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (disposed || !element.clientWidth || !element.clientHeight || element.closest('[hidden]'))
          return
        adjust()
        if (attempted) return
        attempted = true
        try {
          session = bond.current = bridge!.open(
            { projectId: p, areaId, tabId },
            term.cols,
            term.rows,
            receive
          )
          if ((place.current?.entered ?? true) && !talking()) term.focus()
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
      element.removeEventListener('wheel', wheel, true)
      element.removeEventListener('contextmenu', context)
      session?.close()
      term.dispose()
      terminal.current = search.current = null
      bond.current = undefined
      refit.current = () => {}
    }
  }, [run, bridge, p, areaId, tabId])

  const over = status.type !== 'ready' && status.type !== 'opening' ? status : undefined
  const again = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (over && active && host.current?.contains(document.activeElement))
      again.current?.focus({ preventScroll: true })
  }, [over, active])
  function seek(query: string, back = false) {
    find(query)
    if (!query) {
      search.current?.clearDecorations()
      return
    }
    const options = {
      incremental: query !== finding,
      decorations: {
        matchBackground: '#5a5230',
        matchOverviewRuler: '#f5cf83',
        activeMatchBackground: '#b98c1f',
        activeMatchColorOverviewRuler: '#ffffff'
      }
    }
    if (back) search.current?.findPrevious(query, options)
    else search.current?.findNext(query, options)
  }
  return (
    <section className="d-local-terminal" aria-label={tab.title} hidden={!active}>
      <div className="d-local-terminal-screen" ref={host} />
      {/* A window on the canvas has it in the title line of its card. */}
      {!card && <Along id={tab.id} project={p} session />}
      {finding !== undefined && (
        <FindBar
          query={finding}
          count={count}
          find={seek}
          close={() => {
            search.current?.clearDecorations()
            find(undefined)
            terminal.current?.focus()
          }}
        />
      )}
      {(over || !bridge) && (
        <div className="d-local-terminal-end">
          <span role="status">
            {bridge
              ? (lent ? tr('Being viewed on the phone') : ended[over!.type as keyof typeof ended]) +
                (over!.type === 'exit' && over!.exitCode ? ' · ' + over!.exitCode : '')
              : tr('Terminals open in the PC app')}
          </span>
          {bridge && (
            <button ref={again} onClick={() => start(run + 1)}>
              {over!.type === 'moved'
                ? tr('View here')
                : over!.type === 'exit' && (work?.agent ?? 'shell') !== 'shell'
                  ? tr('Continue here')
                  : tr('Open again')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
