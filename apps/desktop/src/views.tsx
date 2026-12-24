import { useEffect, useRef, type RefObject } from 'react'
import { X } from 'lucide-react'
import type { mountBoard } from '@aibo/canvas-bridge'
import {
  Along,
  acceptLine,
  answerView,
  isNews,
  noted,
  post,
  type ViewLine,
  type ViewMessage as Message
} from '@aibo/client'
import type { BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { useEvents, useHost, titleOf } from './shared'

// Screens Aibo builds, on the canvas and at full size. What they may ask is in view-line.ts.
type Handle = Awaited<ReturnType<typeof mountBoard>>
export const isView = (c: BoardCard) => c.payload.artifactType === 'view'
export const viewAddress = (path: string, c: BoardCard) => `${path}/views/${c.id}/${c.payload.view}`

export function useViews(options: {
  path: string
  cards: BoardCard[]
  handle?: Handle
  large: RefObject<HTMLIFrameElement | null>
  opened?: string
  openPage?: (url: string) => void
}) {
  const { client, notify, run, writable, go, root } = useHost()
  const live = useRef(options)
  live.current = options
  const lines = useRef(new Map<Window, ViewLine>())
  const drawn = useRef(
    new Map<string, { problem?: string; height?: number; unread?: string[]; ready?: boolean }>()
  )
  useEffect(() => {
    const listen = ({ data, source, ports: [port] }: MessageEvent) => {
      if (data?.aibo === 'line' && port && source)
        void connect(source as Window, port, String(data.key)).catch(() => port.close())
    }
    // Core knows which line belongs to the page it served, and which one the
    // page made up.
    async function connect(source: Window, port: MessagePort, key: string) {
      const found = await locate(source)
      if (!found) return port.close()
      const { card, big } = found
      if (!(await acceptLine({ client, base: base(card.id) }, key))) return port.close()
      lines.current.get(source)?.port.close()
      const line: ViewLine = { port, view: card.id }
      lines.current.set(source, line)
      port.onmessage = ({ data: message }: MessageEvent<Message>) => {
        if (!message || typeof message.type !== 'string') return
        noted(line, message)
        // Its last words may come when it is no longer on the screen.
        const now = live.current.cards.find(({ id }) => id === card.id) ?? card
        if (message.id === undefined) return told(now, message, big, source)
        const reply = (result: object) => port.postMessage({ id: message.id, ...result })
        answer(now, message, line).then(
          (value) => reply({ value }),
          (error) => reply({ error: error instanceof Error ? error.message : tr("That didn't work.") })
        )
      }
    }
    async function locate(source: Window) {
      // A page can be quicker than the board around it.
      for (let i = 0; i < 50; i++) {
        const { handle, large, opened, cards } = live.current
        const big = !!large.current && source === large.current.contentWindow
        const id = big ? opened : handle?.frame(source)
        const card = cards.find((c) => c.id === id)
        if (card) return { card, big }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
    const base = (id: string) => live.current.path + '/views/' + id
    function told(card: BoardCard, { type, value }: Message, big: boolean, source: Window) {
      if (type === 'zoom') {
        const move = value && { by: Number(value.by), x: Number(value.x), y: Number(value.y) }
        if (!big && move && Object.values(move).every(Number.isFinite))
          live.current.handle?.pinch(source, move)
        return
      }
      if (big) return
      const version = Number(card.payload.view)
      const key = card.id + '/' + version
      const seen = drawn.current.get(key) ?? {}
      drawn.current.set(key, seen)
      if (type === 'problem') seen.problem ??= String(value).slice(0, 1500)
      else if (type === 'size') seen.height = Math.min(Math.max(Number(value) || 1, 1), 20000)
      else if (type === 'ready') {
        seen.ready = true
        if (Array.isArray(value) && value.length)
          seen.unread = value.slice(0, 8).map((flaw) => String(flaw).slice(0, 200))
      } else return
      if (!seen.ready || card.payload.fitted === version) return
      const { problem, height, unread } = seen
      client
        .request(base(card.id) + '/drawn', post({ version, problem, height, unread }))
        .catch(() => {})
    }
    const answer = (card: BoardCard, message: Message, line: ViewLine) =>
      answerView(
        {
          client,
          root,
          base: base(card.id),
          projectId: card.projectId,
          writable,
          ask: (text) => window.dispatchEvent(new CustomEvent('aibo:say', { detail: text })),
          open(target) {
            if ('url' in target) live.current.openPage?.(target.url)
            else if ('issue' in target) go('issues', target.issue)
            else
              window.dispatchEvent(
                new CustomEvent('aibo:visit', {
                  detail: {
                    kind: 'document',
                    projectId: card.projectId,
                    id: target.document,
                    label: tr('Documents')
                  }
                })
              )
          },
          changed: (issue, undo) =>
            notify(tr('Changed issue {issueKey}.', { issueKey: issue.issueKey }), () =>
              run(undo, tr('Undone.'))
            )
        },
        message,
        line
      )
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [client, writable])
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const waiting = useRef(new Set<ViewLine>())
  useEvents((e) => {
    const told = [...lines.current.values()].filter((line) => isNews(line, e))
    if (!told.length) return
    for (const line of told) waiting.current.add(line)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      for (const { port } of waiting.current) port.postMessage({ type: 'changed' })
      waiting.current.clear()
    }, 250)
  })
}

export function LargeView(props: {
  card: BoardCard
  path: string
  frame: RefObject<HTMLIFrameElement | null>
  close: () => void
}) {
  const title = titleOf(props.card)
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => back.current?.focus(), [])
  return (
    <section
      className="d-large-view"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          props.close()
        }
      }}
    >
      <header>
        <strong>{title}</strong>
        <Along id={props.card.id} project={props.card.projectId} />
        <button
          ref={back}
          type="button"
          className="d-icon"
          aria-label={tr('Back to the canvas')}
          onClick={props.close}
        >
          <X size={17} />
        </button>
      </header>
      <iframe
        ref={props.frame}
        src={viewAddress(props.path, props.card)}
        title={title}
        sandbox="allow-scripts allow-forms"
        referrerPolicy="no-referrer"
      />
    </section>
  )
}
