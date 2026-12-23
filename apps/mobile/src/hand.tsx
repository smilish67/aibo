import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUp, ChevronLeft, CornerDownLeft, Square } from 'lucide-react'
import { HandSight, post, projectPath, RequestError } from '@aibo/client'
import { tr } from '@aibo/words'
import { failure, useHost, useLatest } from './host'
import { AskCard, Steps } from './stage'
import type { Talk } from './talk'

type At = { x: number; y: number }
type Field = {
  kind: string
  label: string
  value: string
  many?: boolean
  /** Too much is in it to be written anew. What is written here goes to the caret. */
  adds?: boolean
  options?: string[]
}
type Question = { kind: string; text: string }
/** `fresh`: another page came. */
type Touched = { field?: Field; question?: Question; fresh?: true }

/** The page or program she has in hand, as large as the phone allows. The person can watch, or do
 * something themself with touches and words. A web page is laid out for the phone then. */
export default function HandPage({ talk, start }: { talk: Talk; start: boolean }) {
  const { client, workspace, projectId, back, notify } = useHost()
  const { turn } = talk
  const hand = turn?.hand
  const [title, name] = useState(hand?.title)
  useEffect(() => {
    if (hand) name(hand.title)
  }, [hand])
  const path = projectPath(workspace.id, projectId ?? '') + '/companion'
  const [mine, take] = useState(start)
  const [field, setField] = useState<Field>()
  const [question, setQuestion] = useState<Question>()
  const [marks, mark] = useState<(At & { id: number })[]>([])
  const box = useRef<HTMLDivElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const line = useRef<Promise<unknown>>(Promise.resolve())
  const ask = turn?.asks[0]
  const self = turn?.asks.find((a) => a.self)

  /** One after the other, as fingers do it. */
  function send(step: object) {
    const sent = line.current.then(() => client.request<Touched>(path + '/hand', post(step)))
    line.current = sent.catch(() => {})
    return sent.catch((error) => {
      const code = error instanceof RequestError ? error.code : ''
      if (code === 'not_yours') notify(tr('Being used on the PC.'))
      else if (code !== 'nothing_in_hand') notify(failure(error))
      if (code === 'not_yours' || code === 'nothing_in_hand') take(false)
      return undefined
    })
  }
  useLayoutEffect(() => {
    if (!mine) return
    const { clientWidth: width, clientHeight: height } = box.current!
    void send({ do: 'take', width, height: Math.max(320, height) })
    return () => {
      setField(undefined)
      setQuestion(undefined)
    }
  }, [mine])
  // Her work is over, and nothing is in her hand any more.
  useEffect(() => {
    if (hand) return
    const timer = setTimeout(back, 1200)
    return () => clearTimeout(timer)
  }, [!hand])

  function came(now: Touched | undefined) {
    if (!now) return
    if (now.fresh) whole.current()
    setQuestion(now.question)
    if (!now.question) setField(now.field)
  }
  // Words go in while they are written. What is touched next finds them there.
  const words = useRef<{ text?: string; timer?: ReturnType<typeof setTimeout> }>({})
  async function put(field: Field, text: string) {
    words.current.text = undefined
    clearTimeout(words.current.timer)
    return send({ do: 'type', text, ...(field.adds ? { add: true } : {}) })
  }
  async function settle() {
    const { text } = words.current
    if (field && text !== undefined && !field.adds) await put(field, text)
  }
  function write(text: string) {
    if (!field || field.adds) return
    words.current.text = text
    clearTimeout(words.current.timer)
    words.current.timer = setTimeout(() => void settle(), 320)
  }
  const wheel = useRef({ x: 0, y: 0, busy: false })
  async function scroll(at: At, by: At) {
    const now = wheel.current
    now.x += by.x
    now.y += by.y
    if (now.busy) return
    now.busy = true
    while (Math.abs(now.x) + Math.abs(now.y) > 1) {
      const { x: dx, y: dy } = now
      now.x = now.y = 0
      await send({ do: 'scroll', ...at, dx, dy })
    }
    now.busy = false
  }
  const whole = useFingers(box, picture, {
    async tap(at, spot) {
      if (!mine) return hand && take(true)
      const id = Math.random()
      mark((all) => [...all.slice(-3), { ...spot, id }])
      setTimeout(() => mark((all) => all.filter((m) => m.id !== id)), 600)
      await settle()
      came(await send({ do: 'tap', ...at }))
    },
    scroll: mine ? scroll : undefined
  })
  useEffect(() => whole.current(), [mine, whole])
  async function finish() {
    await settle()
    take(false)
    if (self) void talk.reply(self, self.options[0]!.id).catch((e) => notify(failure(e)))
    else void send({ do: 'give' })
  }
  return (
    <section className="hand" aria-label={title} data-mine={mine || undefined} data-own-touch="">
      <header>
        <button className="icon" aria-label={tr('Back')} onClick={back}>
          <ChevronLeft />
        </button>
        <h1>{title}</h1>
        {mine ? (
          <button className="hand-over" onClick={() => void finish()}>
            {self?.options[0]?.label ?? tr('Please go on')}
          </button>
        ) : (
          hand &&
          !self && (
            <button className="hand-over" onClick={() => take(true)}>
              {tr('Do it myself')}
            </button>
          )
        )}
      </header>
      <div className="hand-box" ref={box}>
        <div ref={picture}>
          {/* Fine enough to be enlarged while someone uses it. */}
          <HandSight path={path + '/sight'} pause={mine ? 140 : 450} least={mine ? 1280 : 320} />
        </div>
        {marks.map(({ id, x, y }) => (
          <i key={id} className="touched" style={{ left: x, top: y }} />
        ))}
      </div>
      {mine ? (
        question ? (
          <PageAsks
            key={question.text}
            question={question}
            answer={async (yes, words) => {
              setQuestion(undefined)
              came(await send({ do: 'answer', yes, words }))
            }}
          />
        ) : (
          field && (
            <Line
              key={field.kind + field.label}
              field={field}
              write={write}
              pick={async (text) => came(await send({ do: 'choose', text }))}
              enter={async (text) => {
                if (field.adds) return void (await put(field, text))
                await settle()
                if (!field.many) came(await send({ do: 'key', key: 'Enter' }))
              }}
            />
          )
        )
      ) : (
        <div className="hand-side">
          {turn && <Steps steps={turn.steps} />}
          {ask && (
            <AskCard
              key={ask.id}
              ask={ask}
              here={ask.self && hand ? () => take(true) : undefined}
              answer={(value) => void talk.reply(ask, value).catch((e) => notify(failure(e)))}
            />
          )}
          {turn && !ask && (
            <button className="stop" onClick={talk.stop}>
              <Square />
              {tr('Stop here')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** The field that was touched, near the thumbs and in letters of the phone's own size. */
function Line({
  field,
  write,
  pick,
  enter
}: {
  field: Field
  write: (text: string) => void
  pick: (text: string) => void
  enter: (text: string) => void
}) {
  const { kind, label, value, many, adds, options } = field
  const [text, set] = useState(adds ? '' : value)
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useEffect(() => input.current?.focus({ preventScroll: true }), [])
  if (options)
    return (
      <div className="hand-line" role="radiogroup" aria-label={label || tr('Choose')}>
        <div className="hand-options">
          {options.map((o, i) => (
            <button
              key={i}
              role="radio"
              aria-checked={o === value}
              onClick={() => pick(o)}
              ref={(el) => {
                if (o === value) el?.scrollIntoView({ block: 'center' })
              }}
            >
              {o}
            </button>
          ))}
        </div>
      </div>
    )
  const shared = {
    ref: input,
    value: text,
    placeholder: label || tr('What you type here goes onto the page'),
    'aria-label': label || tr('Text for the page'),
    autoComplete: 'off',
    autoCapitalize: 'off',
    onChange: (e: { target: { value: string } }) => {
      set(e.target.value)
      write(e.target.value)
    }
  }
  return (
    <form
      className="hand-line"
      onSubmit={(e) => {
        e.preventDefault()
        enter(text)
        if (adds) set('')
        else if (!many) input.current?.blur()
      }}
    >
      {many || adds ? (
        <textarea {...shared} rows={Math.min(4, text.split('\n').length)} />
      ) : (
        <input
          {...shared}
          type={kind === 'text' || kind === 'number' ? 'text' : kind}
          inputMode={kind === 'number' ? 'decimal' : undefined}
          enterKeyHint="go"
        />
      )}
      {(!many || adds) && (
        <button className="round send" aria-label={adds ? tr('Put in') : tr('Enter')}>
          {adds ? <ArrowUp /> : <CornerDownLeft />}
        </button>
      )}
    </form>
  )
}

/** The page itself asks something, in a box that would stand on the desktop of the PC. */
function PageAsks({
  question: { kind, text },
  answer
}: {
  question: Question
  answer: (yes: boolean, words?: string) => void
}) {
  const [words, set] = useState('')
  return (
    <form
      className="card ask hand-asks"
      onSubmit={(e) => {
        e.preventDefault()
        answer(true, words)
      }}
    >
      <b>{text || tr('Continue?')}</b>
      {kind === 'prompt' && (
        <input value={words} autoFocus aria-label={text} onChange={(e) => set(e.target.value)} />
      )}
      <div className="choices">
        <button>{tr('OK')}</button>
        {kind !== 'alert' && (
          <button type="button" onClick={() => answer(false)}>
            {tr('Cancel')}
          </button>
        )}
      </div>
    </form>
  )
}

const within = (n: number, low: number, high: number) => Math.min(Math.max(n, low), high)
/** Fingers on a picture. Two of them move and enlarge it. One presses, or moves what does not fit
 * and then scrolls the page itself. Places are told in thousandths of the picture. What comes back
 * shows the whole of it again. */
function useFingers(
  box: RefObject<HTMLElement | null>,
  picture: RefObject<HTMLElement | null>,
  does: { tap: (at: At, spot: At) => void; scroll?: (at: At, by: At) => void }
) {
  const latest = useLatest(does)
  const whole = useRef(() => {})
  useEffect(() => {
    const area = box.current!
    const image = picture.current!
    let view = { z: 1, x: 0, y: 0 }
    let start: (At & { time: number; moved: boolean }) | undefined
    let last: At[] = []
    let speed = { x: 0, y: 0, time: 0 }
    let coasting = 0
    /** Where it was touched last. The keyboard must not hide it. */
    let touched: number | undefined
    let tall = area.clientHeight
    function place(next: typeof view) {
      const z = within(next.z, 1, 4)
      const room = (size: number, whole: number) => Math.min(0, size - whole * z)
      view = {
        z,
        x: within(next.x, room(area.clientWidth, image.offsetWidth), 0),
        y: within(next.y, room(area.clientHeight, image.offsetHeight), 0)
      }
      image.style.transform = `translate(${view.x}px, ${view.y}px) scale(${z})`
    }
    whole.current = () => {
      cancelAnimationFrame(coasting)
      touched = undefined
      place({ z: 1, x: 0, y: 0 })
    }
    const on = ({ x, y }: At) => ({
      x: within(((x - view.x) / view.z / image.offsetWidth) * 1000, 0, 1000),
      y: within(((y - view.y) / view.z / image.offsetHeight) * 1000, 0, 1000)
    })
    const points = (e: TouchEvent) => {
      const { left, top } = area.getBoundingClientRect()
      return Array.from(e.touches, (t) => ({ x: t.clientX - left, y: t.clientY - top }))
    }
    function drag(at: At, by: At) {
      const { x, y } = view
      place({ ...view, x: x + by.x, y: y + by.y })
      const part = (n: number) => (-n / view.z / image.offsetWidth) * 1000
      const left = { x: part(by.x - view.x + x), y: part(by.y - view.y + y) }
      if (left.x || left.y) latest.current.scroll?.(on(at), left)
    }
    function down(e: TouchEvent) {
      cancelAnimationFrame(coasting)
      last = points(e)
      start = last.length === 1 ? { ...last[0]!, time: e.timeStamp, moved: false } : undefined
      speed = { x: 0, y: 0, time: e.timeStamp }
    }
    function move(e: TouchEvent) {
      if (e.cancelable) e.preventDefault()
      const now = points(e)
      const [a, b] = now
      const [c, d] = last
      if (now.length === last.length && a && c && b && d) {
        const gap = (p: At, q: At) => Math.hypot(p.x - q.x, p.y - q.y) || 1
        const z = within(view.z * (gap(a, b) / gap(c, d)), 1, 4)
        const by = (now: number, before: number, from: number) => now - (before - from) * (z / view.z)
        place({
          z,
          x: by((a.x + b.x) / 2, (c.x + d.x) / 2, view.x),
          y: by((a.y + b.y) / 2, (c.y + d.y) / 2, view.y)
        })
      } else if (now.length === last.length && a && c) {
        if (start && !start.moved && Math.hypot(a.x - start.x, a.y - start.y) < 9) return
        if (start) start.moved = true
        const by = { x: a.x - c.x, y: a.y - c.y }
        const time = Math.max(1, e.timeStamp - speed.time)
        speed = { x: by.x / time, y: by.y / time, time: e.timeStamp }
        drag(a, by)
      }
      last = now
    }
    function up(e: TouchEvent) {
      last = points(e)
      if (last.length || !start) return
      const { moved, time, x, y } = start
      start = undefined
      if (!moved) {
        if (e.type !== 'touchend' || e.timeStamp - time > 700) return
        touched = (y - view.y) / view.z
        return latest.current.tap(on({ x, y }), { x, y })
      }
      if (e.timeStamp - speed.time > 60) return
      // It goes on for a moment, as everything on the phone does.
      let before = performance.now()
      const coast = (now: number) => {
        const past = Math.min(40, now - before)
        before = now
        drag({ x, y }, { x: speed.x * past, y: speed.y * past })
        const slower = 0.94 ** (past / 16)
        speed = { ...speed, x: speed.x * slower, y: speed.y * slower }
        if (Math.hypot(speed.x, speed.y) > 0.03) coasting = requestAnimationFrame(coast)
      }
      coasting = requestAnimationFrame(coast)
    }
    const resized = new ResizeObserver(() => {
      const shorter = area.clientHeight < tall
      tall = area.clientHeight
      place(
        shorter && touched !== undefined
          ? { ...view, y: area.clientHeight * 0.45 - touched * view.z }
          : view
      )
    })
    resized.observe(area)
    resized.observe(image)
    area.addEventListener('touchstart', down, { passive: true })
    area.addEventListener('touchmove', move, { passive: false })
    area.addEventListener('touchend', up)
    area.addEventListener('touchcancel', up)
    return () => {
      cancelAnimationFrame(coasting)
      resized.disconnect()
      area.removeEventListener('touchstart', down)
      area.removeEventListener('touchmove', move)
      area.removeEventListener('touchend', up)
      area.removeEventListener('touchcancel', up)
    }
  }, [box, picture, latest])
  return whole
}
