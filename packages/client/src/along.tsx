import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
  type RefObject
} from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Brain, X } from 'lucide-react'
import { tr } from '@aibo/words'
import { memoryKinds, memoryText, type Memory } from './memory.ts'
import { post, RequestError } from './transport.ts'
import type { ShellProps } from './session.tsx'
import './along.css'

// What a thing went by, as a small sign beside its title, and what opens from it to put that right.

type Client = ShellProps['client']
type Way = {
  client: Client
  /** The workspace in the address of the core. */
  root: string
  /** A guest has no memory to look into. */
  guest: boolean
  /** For a phone, where it is a sheet from below: the screen it stands in, under that screen's toasts. */
  sheet?: RefObject<HTMLElement | null>
  /** Says something, with a way back where there is one. */
  notify: (words: string, undo?: () => void) => void
  failure: (error: unknown) => string
  /** A memory's words as the app shows them. */
  Words: ComponentType<{ source: string }>
}
type Counts = Record<string, number>
type Went = {
  handed?: true
  memories: Memory[]
  corrected: { id: string; title: string; lines: string[] }[]
}

const vault = (root: string) => root + '/arcadia/vault'

/** The numbers of one project, asked for once however many things show them. */
function counted(client: Client, path: string) {
  let numbers: Counts = {}
  let latest = 0
  let off: (() => void) | undefined
  const listeners = new Set<() => void>()
  function read() {
    const asked = ++latest
    client.request<Counts>(path).then(
      (next) => {
        if (asked !== latest) return
        numbers = next
        for (const listener of listeners) listener()
      },
      () => {}
    )
  }
  return {
    get: () => numbers,
    read,
    subscribe(listener: () => void) {
      listeners.add(listener)
      if (listeners.size === 1) {
        read()
        off = client.subscribe((e) => (e.type === 'arcadia:question' || e.type === 'ws:ready') && read())
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size) off!()
      }
    }
  }
}

const Context = createContext<
  (Way & { numbers: (project: string) => ReturnType<typeof counted> }) | null
>(null)

export function AlongProvider({ children, ...way }: Way & { children: ReactNode }) {
  const numbers = useMemo(() => {
    const projects = new Map<string, ReturnType<typeof counted>>()
    return (project: string) => {
      let known = projects.get(project)
      if (!known) {
        known = counted(way.client, vault(way.root) + '/along?project=' + encodeURIComponent(project))
        projects.set(project, known)
      }
      return known
    }
  }, [way.client, way.root])
  return <Context.Provider value={{ ...way, numbers }}>{children}</Context.Provider>
}

const nothing: Counts = {}
const none = { get: () => nothing, read() {}, subscribe: () => () => {} }

type Props = {
  /** The thing: a document, a view, an issue or a session. */
  id: string
  project: string
  /** Work that was handed on, not something that was made. */
  session?: boolean
  /** The place in a card of the canvas. */
  slot?: string
}

export function Along({ id, project, session, slot }: Props) {
  const way = useContext(Context)!
  const store = way.guest ? none : way.numbers(project)
  const count = useSyncExternalStore(store.subscribe, store.get)[id]
  const [open, show] = useState(false)
  const sign = useRef<HTMLButtonElement>(null)
  if (!count && !open) return null
  const words = session
    ? tr('{count} {count/memory/memories} passed on', { count: count ?? 0 })
    : tr('Made with {count} {count/memory/memories} in mind', { count: count ?? 0 })
  return (
    <>
      <button
        ref={sign}
        type="button"
        slot={slot}
        className="along-sign"
        data-touch={way.sheet ? true : undefined}
        title={words}
        aria-label={words}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation()
          e.currentTarget.focus({ preventScroll: true })
          show(!open)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
          if (e.key !== 'Escape' || !open) return
          e.preventDefault()
          e.stopPropagation()
          show(false)
        }}
      >
        <Brain aria-hidden="true" />
        {count}
      </button>
      {open &&
        createPortal(
          <Panel id={id} session={session} sign={sign.current!} changed={store.read} close={show} />,
          way.sheet?.current ?? document.body
        )}
    </>
  )
}

/** At the sign, on the side that has more room, and inside the window. */
function place(panel: HTMLElement, sign: DOMRect) {
  const edge = 8
  const width = Math.min(340, innerWidth - 2 * edge)
  const below = innerHeight - sign.bottom - 2 * edge
  const above = sign.top - 2 * edge
  const under = below >= Math.min(panel.scrollHeight, 260) || below >= above
  Object.assign(panel.style, {
    width: width + 'px',
    left: Math.max(edge, Math.min(sign.right - width, innerWidth - width - edge)) + 'px',
    top: under ? sign.bottom + 6 + 'px' : 'auto',
    bottom: under ? 'auto' : innerHeight - sign.top + 6 + 'px',
    maxHeight: (under ? below : above) + 'px'
  })
}

function Panel({
  id,
  session,
  sign,
  changed,
  close
}: {
  id: string
  session?: boolean
  sign: HTMLElement
  changed: () => void
  close: (open: false) => void
}) {
  const { client, root, sheet, notify, failure } = useContext(Context)!
  const [went, set] = useState<Went>()
  const [version, again] = useState(0)
  /** The memory being written, which stays whatever happens to it elsewhere. */
  const [writing, write] = useState<Memory>()
  const panel = useRef<HTMLDivElement>(null)
  const path = vault(root)
  const handed = session || went?.handed
  const heading = handed ? tr('What was passed on') : tr('What it went by')

  useEffect(
    () =>
      client.subscribe(
        (e) => (e.type === 'arcadia:question' || e.type === 'ws:ready') && again((n) => n + 1)
      ),
    [client]
  )
  useEffect(() => {
    const life = new AbortController()
    client.request<Went>(path + '/along/' + id, { signal: life.signal }).then(
      (next) => life.signal.aborted || set(next),
      (error) => {
        if (life.signal.aborted) return
        if (error instanceof RequestError && error.status === 404) set({ memories: [], corrected: [] })
        else notify(failure(error))
      }
    )
    return () => life.abort()
  }, [client, path, id, version])

  const memories = [...(went?.memories ?? [])]
  if (writing && !memories.some((m) => m.id === writing.id)) memories.push(writing)
  const empty = !!went && !memories.length && !went.corrected.length

  /** Back to where the person was, or to the thing itself once the sign has gone. */
  function leave() {
    const card = sign.assignedSlot?.closest<HTMLElement>('[tabindex]')
    ;(empty ? card : sign)?.focus({ preventScroll: true })

    close(false)
  }
  useEffect(() => {
    if (empty) leave()
  }, [empty])

  useLayoutEffect(() => panel.current!.focus({ preventScroll: true }), [])
  useLayoutEffect(() => {
    if (sheet) return
    let frame = 0
    // The canvas can move or zoom under it, and its tab can be left.
    const follow = () => {
      if (!sign.isConnected || !sign.getClientRects().length) return close(false)
      place(panel.current!, sign.getBoundingClientRect())
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [sheet])
  useEffect(() => {
    if (sheet) return
    const inside = (target: EventTarget | null) =>
      target instanceof Element &&
      (panel.current!.contains(target) || sign.contains(target) || !!target.closest('.d-toast'))
    function away(event: Event) {
      if (inside(event.target)) return
      // What is being written is kept before the field goes.
      const field = document.activeElement
      if (field instanceof HTMLElement && panel.current!.contains(field)) field.blur()
      close(false)
      setTimeout(() => {
        if (document.activeElement === document.body && sign.isConnected)
          sign.focus({ preventScroll: true })
      })
    }
    // A press inside a built view or a page stays in there, so only the window hears of it.
    const framed = () => document.activeElement?.tagName === 'IFRAME' && close(false)
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('blur', framed)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      window.removeEventListener('blur', framed)
    }
  }, [sheet])

  function keys(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      leave()
    }
    if (e.key !== 'Tab') return
    const all = [
      ...panel.current!.querySelectorAll<HTMLElement>('button, textarea, a[href], [tabindex="0"]')
    ]
    const edge = e.shiftKey ? all[0] : all.at(-1)
    if (
      all.length &&
      (document.activeElement === edge || (e.shiftKey && document.activeElement === panel.current))
    ) {
      e.preventDefault()
      ;(e.shiftKey ? all.at(-1)! : all[0]!).focus()
    }
  }

  async function send(at: string, body: object, method = 'POST') {
    const answer = await client.request<{ name?: string }>(path + at, { ...post(body), method })
    again((n) => n + 1)
    changed()
    return answer
  }
  const run = (work: () => Promise<unknown>) => void work().catch((error) => notify(failure(error)))
  function put(m: Memory) {
    panel.current!.focus({ preventScroll: true })
    run(async () => {
      const wrong = m.guess
      const { name } = await send(
        wrong ? '/guess' : '/archive',
        wrong ? { title: m.title, right: false } : { title: m.title }
      )
      const words = wrong
        ? sheet
          ? tr("It won't be guessed again.")
          : tr("“{title}” won't be guessed again.", { title: m.title })
        : sheet
          ? tr('Forgotten.')
          : tr('Forgot “{title}”.', { title: m.title })
      notify(words, () => run(() => send('/restore', { name })))
    })
  }
  async function save(m: Memory, body: string) {
    try {
      await send('/note', { title: m.title, body }, 'PUT')
      return true
    } catch (error) {
      notify(failure(error))
      return false
    }
  }

  return (
    <>
      {sheet && <div className="along-scrim" onClick={leave} />}
      <div
        ref={panel}
        className="along"
        data-sheet={sheet ? true : undefined}
        data-own-touch={sheet ? true : undefined}
        role="dialog"
        aria-label={heading}
        aria-modal={sheet ? true : undefined}
        tabIndex={-1}
        onKeyDown={keys}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <header>
          <h2>{heading}</h2>
          {sheet && (
            <button type="button" className="along-close" aria-label={tr('Close')} onClick={leave}>
              <X />
            </button>
          )}
        </header>
        {memories.map((m) => (
          <Line
            key={m.id}
            memory={m}
            writing={write}
            save={(body) => save(m, body)}
            put={() => put(m)}
            rest={() => panel.current!.focus({ preventScroll: true })}
          />
        ))}
        {went?.corrected.map((thing) => (
          <section key={thing.id} className="along-corrected">
            <h3>{tr('What you changed in ‘{title}’', { title: thing.title })}</h3>
            {thing.lines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
            <button
              type="button"
              onClick={() => {
                panel.current!.focus({ preventScroll: true })
                run(() => send('/along/corrected', { id: thing.id, right: false }))
              }}
            >
              {tr('Not meant like that')}
            </button>
          </section>
        ))}
      </div>
    </>
  )
}

/** One memory. A click on its words changes them where they stand. */
function Line({
  memory,
  writing,
  save,
  put,
  rest
}: {
  memory: Memory
  writing: (memory?: Memory) => void
  save: (body: string) => Promise<boolean>
  put: () => void
  /** Takes the keyboard once the field is gone. */
  rest: () => void
}) {
  const { Words } = useContext(Context)!
  const [draft, change] = useState<string>()
  /** The words as they were when the writing began. */
  const before = useRef('')
  const { title, kind, guess, body } = memory
  const colour = memoryKinds[kind][1]
  const begin = () => {
    before.current = body
    change(body)
    writing(memory)
  }
  const end = () => {
    change(undefined)
    writing(undefined)
  }
  async function finish() {
    const text = draft?.trim()
    if (!text || text === before.current || (await save(text))) end()
  }
  return (
    <section className="along-memory" aria-label={title}>
      <div>
        <i
          role="img"
          aria-label={memoryKinds[kind][0]}
          style={guess ? { boxShadow: 'inset 0 0 0 1.5px ' + colour } : { background: colour }}
        />
        <h3>
          {title}
          {guess && <small>{tr('Guess')}</small>}
        </h3>
        <button type="button" onClick={put}>
          {guess ? tr("That's wrong") : tr('Forget')}
        </button>
      </div>
      {draft === undefined ? (
        <div
          className="along-words"
          role="button"
          tabIndex={0}
          title={tr('Click to edit')}
          onClick={(e) => {
            if (!(e.target as Element).closest('a') && getSelection()?.isCollapsed) begin()
          }}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return
            e.preventDefault()
            begin()
          }}
        >
          <Words source={memoryText(body)} />
        </div>
      ) : (
        <textarea
          aria-label={tr('Memory text')}
          autoFocus
          maxLength={6000}
          value={draft}
          onFocus={(e) => e.target.setSelectionRange(draft.length, draft.length)}
          onChange={(e) => change(e.target.value)}
          onBlur={() => void finish()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              // The field goes first, or leaving it would keep what was given up.
              flushSync(end)
              rest()
            }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              void finish().then(rest)
            }
          }}
        />
      )}
    </section>
  )
}
