// The windows on the canvas: a session, a web page or a file of the work folder as it is right
// now. The board draws the card around each and says where it is, everything inside is here.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, FileText, Globe, Play, RefreshCw } from 'lucide-react'
import { windowKind, type mountBoard, type WindowKind } from '@aibo/canvas-bridge'
import { Part } from '@aibo/client'
import type { BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { Favicon } from './agent-icon'
import { scopeKey, scopePath } from './areas'
import { LocalTerminal } from './local-terminal'
import { SessionIcon, useSession, useSessions } from './sessions'
import { string, titleOf, updated, useHost } from './shared'
import { SourceFile } from './source-file'
import { iconOf, useVisits } from './web-history'
import { PagePicture, track, useAddress, usePage, type Message, type Size } from './web-page'
import './windows.css'

type Handle = Awaited<ReturnType<typeof mountBoard>>
type Common = {
  p: string
  path: string
  scale: number
  /** The board is on screen. */
  active: boolean
  openPage: (url: string) => void
}
type Inside = Common & {
  card: BoardCard
  handle: Handle
  areaId: string
  /** On screen, or close to it. */
  near: boolean
  entered: boolean
  leave: () => void
}

/** Which window has the pointer and the keyboard, and how someone gets in and out. */
export function useEntered(handle: Handle | undefined, active: boolean) {
  const [entered, set] = useState<string>()
  // A page lies over the board, so it cannot stay when the board moves on under it.
  const [over, lies] = useState(false)
  const wanted = useRef<string>(undefined)
  const leave = () => {
    wanted.current = undefined
    set(undefined)
  }
  const enter = async (card: BoardCard) => {
    if (!windowKind(card) || !handle) return
    // Bringing it into view moves the board, which would put the person out again.
    wanted.current = card.id
    const cancel = () => (wanted.current = undefined)
    document.addEventListener('pointerdown', cancel, { capture: true, once: true })
    await handle.show(card.id)
    document.removeEventListener('pointerdown', cancel, true)
    if (wanted.current !== card.id) return
    lies(windowKind(card) === 'page')
    set(card.id)
  }
  useEffect(() => {
    if (!active) leave()
  }, [active])
  useEffect(() => {
    if (!handle) return
    handle.enter(entered ?? null)
    if (!entered) return
    const inside = (e: Event) =>
      e.composedPath().some((el) => el instanceof HTMLElement && el.slot.endsWith('-' + entered))
    const away = (e: Event) => !inside(e) && leave()
    // Escape alone belongs to whatever runs in there.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !e.shiftKey) return
      e.preventDefault()
      e.stopPropagation()
      leave()
    }
    document.addEventListener('pointerdown', away, true)
    document.addEventListener('focusin', away)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      document.removeEventListener('focusin', away)
      document.removeEventListener('keydown', key, true)
    }
  }, [handle, entered])
  return { entered, enter, leave, moved: () => entered && over && leave() }
}

export function Windows({
  cards,
  handle,
  entered,
  leave,
  ...common
}: Common & { cards: BoardCard[]; handle: Handle; entered?: string; leave: () => void }) {
  return cards.map((card) => {
    const kind = windowKind(card)
    const Contents = kind && contents[kind]
    return (
      Contents && (
        <Frame key={card.id} card={card} handle={handle}>
          {(near) => (
            <Contents
              {...common}
              card={card}
              handle={handle}
              areaId={string(card.payload.areaId) || 'main'}
              near={near && common.active}
              entered={entered === card.id}
              leave={leave}
            />
          )}
        </Frame>
      )
    )
  })
}
const contents: Record<WindowKind, (props: Inside) => ReactNode> = {
  session: SessionWindow,
  page: PageWindow,
  file: FileWindow
}

function Frame({
  card,
  handle,
  children
}: {
  card: BoardCard
  handle: Handle
  children: (near: boolean) => ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const [near, set] = useState(false)
  useEffect(() => {
    // The board scrolls inside the window, so the margin has to be that of its own frame.
    const options = { scrollMargin: '240px' } as IntersectionObserverInit
    const watch = new IntersectionObserver(([entry]) => set(entry.isIntersecting), options)
    watch.observe(box.current!)
    return () => watch.disconnect()
  }, [])
  return createPortal(
    <div className="cw" slot={'window-' + card.id} ref={box}>
      <Part>{children(near)}</Part>
    </div>,
    handle.host
  )
}
/** The small picture before the name of the card, and buttons behind it. */
function Head({
  card,
  handle,
  icon,
  children
}: Pick<Inside, 'card' | 'handle'> & { icon: ReactNode; children?: ReactNode }) {
  return createPortal(
    <>
      <span className="cw-icon" slot={'icon-' + card.id}>
        {icon}
      </span>
      {children && (
        <span className="cw-tools" slot={'tools-' + card.id}>
          {children}
        </span>
      )}
    </>,
    handle.host
  )
}

/** The zoom of the board once it has come to rest. */
function useSettled(scale: number) {
  const [settled, set] = useState(scale)
  useEffect(() => {
    const timer = setTimeout(set, 160, scale)
    return () => clearTimeout(timer)
  }, [scale])
  return settled
}

function SessionWindow(props: Inside) {
  const { card, handle, p, areaId, near, entered, openPage } = props
  const id = string(card.payload.refId)
  const { ready, refresh, look } = useSessions()
  const session = useSession(id)
  const [started, start] = useState(false)
  const alive = !!session?.alive
  // Looking at the board starts nothing. What runs is shown, and stays to be read when it ends.
  useEffect(() => {
    if (near && alive) start(true)
  }, [near, alive])
  const known = !!session
  useEffect(() => {
    if (!known) refresh()
  }, [id, known])
  useEffect(() => {
    if (!entered) return
    look(id)
    return () => look(undefined)
  }, [entered, id, look])
  const scale = useSettled(props.scale)
  const agent = session?.agent ?? (card.payload.launch as { agent?: string } | undefined)?.agent
  return (
    <>
      <Head
        card={card}
        handle={handle}
        icon={<SessionIcon session={session} agent={agent as 'agy'} />}
      />
      {started ? (
        <div className="cw-edge">
          {/* A terminal measures in real pixels, so it is kept out of the zoom of the board. */}
          <div className="cw-fill" style={{ zoom: 1 / scale }}>
            <LocalTerminal
              tab={{ id, kind: 'terminal', title: titleOf(card) }}
              p={p}
              areaId={areaId}
              active={near}
              card={{ entered, scale }}
              openLink={openPage}
            />
          </div>
        </div>
      ) : (
        ready &&
        !alive && (
          <div className="cw-rest">
            <button onClick={() => start(true)}>
              <Play />
              {agent && agent !== 'shell' ? tr('Continue here') : tr('Open again')}
            </button>
          </div>
        )
      )}
    </>
  )
}

/** The size a page is laid out at. A card shows it smaller, as it is meant for a whole window. */
function useLayoutSize(box: RefObject<HTMLElement | null>) {
  const [size, set] = useState<Size>()
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const read = () => {
      // In units of the board, so its zoom does not count. It only shifts them by a rounding.
      const { offsetWidth: w, offsetHeight: h } = box.current!
      if (!w || !h) return
      const next = { width: Math.round(w / 0.75), height: Math.round(h / 0.75) }
      const same = (a: number, b: number) => Math.abs(a - b) < 5
      set((now) => (now && same(now.width, next.width) && same(now.height, next.height) ? now : next))
    }
    read()
    const watch = new ResizeObserver(() => {
      clearTimeout(timer)
      timer = setTimeout(read, 150)
    })
    watch.observe(box.current!)
    return () => {
      clearTimeout(timer)
      watch.disconnect()
    }
  }, [box])
  return size
}

/** The rounding of a card on the board, inside its border. */
const corner = 15
function PageWindow(props: Inside) {
  const { card, handle, p, path, areaId, near, entered, leave, openPage } = props
  const { client } = useHost()
  const address = string(card.payload.url)
  const { state, page } = usePage(scopeKey(p, areaId) + '/' + string(card.payload.refId), receive, 1500)
  const failed = !!state?.error
  const shown = !!state && !failed && !state.afar
  function receive(m: Message) {
    if (m.type === 'open') openPage(m.url)
    if (m.type !== 'key') return
    const key = m.key.toLowerCase()
    if (key === 'escape') leave()
    else if (key === 'f5' || (key === 'r' && !m.altKey))
      page.command(m.shiftKey ? 'hardReload' : 'reload')
    else if (m.altKey) page.command(key === 'arrowleft' ? 'back' : 'forward')
    else if (key === 'f12') page.command('inspect')
    else if (!['l', 'f', '+', '-', '=', '0'].includes(key))
      window.dispatchEvent(new KeyboardEvent('keydown', { ...m, cancelable: true }))
  }
  useAddress(state, { url: address, title: titleOf(card) }, (to) => {
    client.request(scopePath(path + '/windows/' + card.id, areaId), updated('PATCH', to)).catch(() => {})
  })
  const box = useRef<HTMLDivElement>(null)
  const size = useLayoutSize(box)
  useEffect(() => {
    if (!near || !size) return
    if (address) page.start(address)
    page.show(size)
    return () => page.show(null)
  }, [near, page, size])
  useLayoutEffect(() => {
    if (!entered || !shown || !size) return
    let over = false
    const wide = box.current!.offsetWidth / size.width
    const drawn = () => (box.current?.getBoundingClientRect().width ?? 0) / size.width
    const radius = Math.round((corner * drawn()) / wide)
    const stop = track(
      box.current!,
      (rect, covered) => {
        // Whoever leaves sees the page as they left it, not as it was when they came.
        if (covered || (over && box.current?.checkVisibility())) page.command('cover')
        else page.place(rect, { ...size, scale: drawn(), radius })
      },
      radius
    )
    page.command('focus')
    return () => {
      over = true
      stop()
    }
  }, [entered, shown, page, size])
  useVisits()
  return (
    <>
      <Head
        card={card}
        handle={handle}
        icon={
          <Favicon src={state?.icon || iconOf(address)}>
            <Globe />
          </Favicon>
        }
      >
        {state && (
          <>
            {state.back && (
              <button
                title={tr('Back§browser')}
                aria-label={tr('Back§browser')}
                onClick={() => page.command('back')}
              >
                <ArrowLeft />
              </button>
            )}
            <button
              title={tr('Reload')}
              aria-label={tr('Reload')}
              onClick={() => (failed ? page.navigate(state.url) : page.command('reload'))}
            >
              <RefreshCw />
            </button>
          </>
        )}
      </Head>
      <div className="cw-fill" ref={box}>
        {!failed && <PagePicture page={page} />}
      </div>
      {!window.aiboWeb ? (
        <div className="cw-rest">{tr('Web pages open in the PC app')}</div>
      ) : state?.afar ? (
        <div className="cw-rest" role="status">
          {tr('Being used on the phone')}
          <button onClick={() => page.command('fetch')}>{tr('Do it here')}</button>
        </div>
      ) : (
        failed && (
          <div className="cw-rest" role="alert">
            {state.error === 'blocked'
              ? tr("This address can't be opened")
              : tr("Couldn't reach the page")}
            {state.error === 'load' && (
              <button onClick={() => page.navigate(state.url)}>{tr('Try again')}</button>
            )}
          </div>
        )
      )}
    </>
  )
}

function FileWindow({ card, handle, path, areaId, near, entered }: Inside) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (entered) box.current?.querySelector('pre')?.focus({ preventScroll: true })
  }, [entered])
  return (
    <>
      <Head card={card} handle={handle} icon={<FileText />} />
      <div className="cw-fill" ref={box}>
        <SourceFile
          path={string(card.payload.path)}
          url={scopePath(path + '/source', areaId)}
          active={near}
        />
      </div>
    </>
  )
}
