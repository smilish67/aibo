import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import {
  AppWindow,
  ArrowUp,
  FileText,
  Globe,
  History,
  LayoutGrid,
  LoaderCircle,
  MousePointer2,
  Mic,
  Search,
  Settings2,
  SquareTerminal,
  Pencil,
  Trash2,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import {
  askDetail,
  askTitle,
  dayMarks,
  enableAudio,
  engineSpeaks,
  instructionLabel,
  Portrait,
  post,
  speaking,
  subtitle,
  unbroken,
  underWay,
  useEars,
  usePerformance,
  useSpeech,
  voices,
  type Making,
  type Speaking,
  type WorkStep
} from '@aibo/client'
import type { AssistantLink, Emotion } from '@aibo/protocol'
import { useReportMarkdown } from '@aibo/work-ui'
import { language, tr } from '@aibo/words'
import { scopeKey, scopePath, useAreas } from './areas'
import { HandCard, useHolding } from './hand'
import { useCompanionFiles, maxRefs } from './companion-files'
import { ConnectAgent, connected } from './machine'
import { usePC } from './pc'
import { ReadPrompt } from './read-access'
import { useGaze } from './guidance'
import { hands } from './hands'
import { stopMaking, useAside, useMakings } from './makings'
import { questionTargets } from './subject'
import { failure, localReview, updated, useHost, type Lead, type Section } from './shared'
import { useDisplayHistory, type Line, type Trail } from './conversation'
import type { AskFrame, Conversation, createDraftStore, Doing } from './assistant'
import { LinkIcon } from './link-icon'
import { Hold, useOutside, writes, type Comes } from './outside'
import { sit, sizeOf, sizes, useSeat, type Size } from './seat'
import './stage.css'

type Voice = { engine?: boolean; speaks?: boolean; workerSttReady?: boolean; workerReady?: boolean }

const icons = {
  search: Search,
  page: Globe,
  read: FileText,
  edit: Pencil,
  run: SquareTerminal,
  app: LayoutGrid,
  hand: MousePointer2
}
/** A row of buttons where exactly one is on. */
function Pick<T extends string>({
  label,
  value,
  options,
  change
}: {
  label: string
  value: T
  options: Record<T, string>
  change: (v: T) => void
}) {
  return (
    <div className="st-pick" role="radiogroup" aria-label={label}>
      {(Object.keys(options) as T[]).map((key) => (
        <button key={key} role="radio" aria-checked={key === value} onClick={() => change(key)}>
          {options[key]}
        </button>
      ))}
    </div>
  )
}

function Ask({ frame, answer }: { frame: AskFrame; answer: (value: string) => void }) {
  const first = useRef<HTMLButtonElement>(null)
  const title = askTitle(frame)
  const Detail = askDetail(frame)
  return (
    <div className="st-ask" role="group" aria-label={title} data-kind={frame.kind}>
      <b>{title}</b>
      {frame.detail && <Detail>{frame.detail}</Detail>}
      <div>
        {frame.options.map((o, i) => (
          <button key={o.id} ref={i ? undefined : first} onClick={() => answer(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function Step({ step }: { step: Pick<WorkStep, 'kind' | 'label' | 'failed'> & { done?: boolean } }) {
  const Icon = icons[step.kind]
  return (
    <li data-failed={step.failed} data-now={step.done === false || undefined}>
      <Icon />
      <span className="d-truncate">{step.label.replace(/^https?:\/\/(www\.)?/, '')}</span>
    </li>
  )
}

/** What Aibo is doing now. The steps before it are one click away. */
function Working({ doing }: { doing: Doing }) {
  const [all, show] = useState(false)
  const step: WorkStep | undefined = doing.steps.findLast((s) => !s.done) ?? doing.steps.at(-1)
  if (!step)
    return (
      <span className="st-thinking" role="status" aria-label={tr('Thinking about it')}>
        <i />
        <i />
        <i />
      </span>
    )
  const Icon = icons[step.kind]
  const more = doing.steps.length > 1
  return (
    <div className="st-doing">
      {all && more && (
        <ol className="st-steps" aria-label={tr('What was done so far')}>
          {doing.steps.slice(-9).map((s) => (
            <Step key={s.id} step={s} />
          ))}
        </ol>
      )}
      <button
        className="st-working"
        role="status"
        disabled={!more}
        aria-expanded={more ? all : undefined}
        onClick={() => show(!all)}
      >
        <Icon />
        <span className="d-truncate">{step.label.replace(/^https?:\/\/(www\.)?/, '')}</span>
        {more && <small>{doing.steps.length}</small>}
      </button>
    </div>
  )
}

/** Something Aibo makes that the person can't see where they are. One press leads there. */
function Beside({
  making,
  stop,
  visit
}: {
  making: Making
  stop: () => void
  visit: (link: Lead) => void
}) {
  const { id, title, place, card, links, doing, state } = making
  const target = card ?? (place && id)
  const { projectId } = useHost()
  const link: AssistantLink | undefined =
    target && projectId ? { kind: 'board', projectId, id: target, label: title } : links?.[0]
  const how = {
    waiting: tr('Comes next'),
    working: doing ?? tr('Making it'),
    done: tr('It is there'),
    failed: tr("Couldn't be finished"),
    stopped: tr('Stopped.')
  }[state]
  return (
    <div className="st-making" data-state={state} role="status">
      <button disabled={!link} onClick={() => link && visit(link)}>
        <i />
        <span>
          <strong className="d-truncate">{title}</strong>
          <small className="d-truncate">{how}</small>
        </span>
      </button>
      {underWay(making) && (
        <button title={tr('Stop')} aria-label={tr('Stop “{title}”', { title })} onClick={stop}>
          <X />
        </button>
      )}
    </div>
  )
}

/** So many at once. Of the older ones only their number is told. */
const beside = 3

/** Opens a page or a file of the past in the project on screen. */
const Said = ({ text }: { text: string }) => (
  <div className="d-spoken st-said">{useReportMarkdown(text).content}</div>
)
const revisit = (detail: { url?: string; path?: string }) =>
  window.dispatchEvent(new CustomEvent('aibo:open', { detail }))

/** The way to an answer, folded under it. */
function Way({
  trail,
  visit
}: {
  trail: Trail
  visit: (link: { url?: string; path?: string }) => void
}) {
  return (
    <details className="st-way">
      <summary>{tr('{count} {count/step/steps} taken', { count: trail.steps.length })}</summary>
      <ol className="st-steps">
        {trail.steps.map((s, i) => (
          <Step key={i} step={s} />
        ))}
      </ol>
      {trail.files.map((f) => (
        <button key={f.path} onClick={() => visit({ path: f.path })}>
          <span className="d-truncate">{f.path}</span>
          <b>+{f.added}</b>
          <i>−{f.removed}</i>
        </button>
      ))}
      {trail.pages.map((page) => (
        <button key={page.url} title={page.url} onClick={() => visit({ url: page.url })}>
          <span className="d-truncate">{page.title}</span>
        </button>
      ))}
    </details>
  )
}

export function Assistant({
  section,
  lines: live,
  draftStore,
  visit,
  settings,
  first,
  pending,
  answer,
  back
}: {
  /** The way back after Aibo moved the screen. */
  back?: ReactNode
  section?: Section
  sight: string
  lines: Conversation | []
  draftStore: ReturnType<typeof createDraftStore>
  visit: (link: Lead) => void
  settings?: Extract<AssistantLink, { kind: 'settings' }>
  first: string | null
  pending: boolean
  /** Without a request it is something that is made beside the talk that asked. */
  answer: (slot: string, request: string | undefined, frame: AskFrame, value: string) => Promise<unknown>
}) {
  const host = useHost()
  const {
    client,
    root,
    workspace,
    character,
    projectId: p,
    chooseRefs,
    focus,
    ask,
    writable,
    notify,
    go
  } = host
  const pc = usePC()
  const lookAt = useGaze()
  const [open, toggle] = useState<'history' | 'settings'>()
  useEffect(() => {
    if (!settings) return
    if (localReview) pc.open(settings.page)
    else go('studio')
  }, [settings])
  const { selected } = useAreas()
  const area = p ? selected(p) : 'main'
  const slot = p ? scopeKey(p, area) : ''
  const companion = scopePath(`${root}/projects/${p}/companion`, area)
  const batch = Array.isArray(live) ? undefined : live
  const display = useDisplayHistory(area, live)
  const { lines } = display
  const last = lines.at(-1)
  const days = dayMarks(lines.map((l) => l.at))
  const requests = writable ? batch?.requests : undefined
  const doing = pending ? batch?.doing : undefined
  const makings = useMakings(slot)
  const atWork = makings.some(underWay)
  const aside = useAside(slot)
  // Outside her window nobody sees the canvas.
  const told = (out: boolean) => (out ? makings : aside).toReversed()
  // The request itself waits for its question. Beside what is being made the talk goes on.
  const waits = doing?.asks[0]
  const question = waits ?? (writable ? makings.find(({ asks }) => asks.length)?.asks[0] : undefined)
  const hand = doing?.hand ?? makings.find(({ hand }) => hand)?.hand
  useHolding(slot, hand)
  const name = character?.manifest.displayName || tr('Aibo')

  // --- Voice, language and subtitles ----------------------------------------
  const [style, setStyle] = useState(speaking)
  const [voice, setVoice] = useState<Voice>({})
  const [joining, join] = useState(false)
  const look = useCallback(async () => {
    const [s, v] = await Promise.all([
      client.request<Speaking>(root + '/assistant/speaking').catch(() => undefined),
      client.request<Voice>(root + '/voice/health').catch(() => undefined)
    ])
    if (s) setStyle(s)
    if (v) setVoice(v)
    return v
  }, [client, root])
  useEffect(() => {
    void look()
    // Also when she has answered: she changes it herself when asked to.
  }, [look, character?.id, pc.status?.settings.voicePort, !!pending])
  const engine = useCallback(
    (action: 'connect' | 'prepare') =>
      client.request<{ connected: boolean }>(root + '/voice/engine', post({ action })),
    [client, root]
  )
  async function restyle(next: Speaking) {
    const before = style
    setStyle(next)
    try {
      await client.request(root + '/assistant/speaking', updated('PUT', next))
    } catch (e) {
      setStyle(before)
      notify(failure(e))
      return
    }
    if (next.language !== before.language) {
      performance.interrupt()
      const v = await look()
      if (!engineSpeaks(next.language)) return
      if (v?.engine) void engine('prepare').catch(() => {})
      else await connect(v?.speaks)
    }
  }
  /** Where a voice and hearing are set up, for a notice about their absence. */
  const toVoice: [(() => void)?, string?] = localReview ? [() => pc.open('voice'), tr('Set it up')] : []
  /** Looks for a voice of her own. One that speaks already is no reason to complain about none. */
  async function connect(speaks?: boolean) {
    join(true)
    try {
      if ((await engine('connect')).connected) await engine('prepare')
      else if (!speaks) notify(tr('Found no installed voice on this PC.'), ...toVoice)
    } catch {
      notify(tr("Couldn't turn on the voice. Please try again."))
    } finally {
      join(false)
      await look()
    }
  }
  const [muted, mute] = useState(() => localStorage.getItem('aibo-muted') === '1')
  const audio = useSpeech(workspace.id)
  const performance = usePerformance(
    client,
    slot,
    character?.manifest.handle,
    !muted && voice.speaks !== false,
    audio
  )
  useLayoutEffect(() => performance.interrupt, [slot, workspace.id, character?.id])
  const talking = useRef(false)
  talking.current = audio.playing
  const send = useRef<(text: string, place: string, handsOff?: boolean) => void>(() => {})
  const ears = useEars(workspace.id, {
    talking: () => talking.current,
    heard: () => performance.interrupt(),
    place: slot,
    began: hands.off,
    said: (text, place, handsOff) => send.current(text, place, handsOff)
  })
  const listening = ears.state !== 'off'
  const outside = useOutside({
    busy: pending || atWork || listening || audio.playing || performance.talking || !!requests?.length,
    asks: !!question || !!requests?.length,
    news: pending || aside.some(({ news }) => news)
  })
  // A microphone nobody can see must not stay open. Outside her window she shows that it is.
  const resume = useRef(false)
  const unseen = outside.hidden && !outside.shown
  const cover = useCallback(() => {
    resume.current = true
    ears.stop()
  }, [ears.stop])
  useEffect(() => {
    if (!unseen && resume.current) {
      resume.current = false
      void ears.start()
    }
    if (!unseen || !listening) return
    if (!outside.able) return cover()
    // She is on her way out.
    const timer = setTimeout(cover, 4000)
    return () => clearTimeout(timer)
  }, [outside.able, unseen, listening, ears.start, cover])
  useEffect(() => {
    const secret = (e: FocusEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'password') ears.stop()
    }
    document.addEventListener('focusin', secret)
    return () => document.removeEventListener('focusin', secret)
  }, [ears.stop])
  async function microphone() {
    resume.current = false
    if (listening) return ears.stop()
    void enableAudio().catch(() => {})
    let v = voice
    if (!v.workerSttReady) {
      await connect(true)
      v = (await look()) ?? v
    } else if (v.engine) void engine('prepare').catch(() => {})
    if (v.workerSttReady) await ears.start()
    else notify(tr("Aibo can't hear on this PC yet."), ...toVoice)
  }

  // --- Expression -----------------------------------------------------------
  const [emotion, express] = useState<Emotion>('neutral')
  useEffect(() => {
    if (!last || last.mine || last.restored) return
    express(last.error ? 'apologetic' : 'happy')
    const id = setTimeout(() => express('neutral'), 2500)
    return () => clearTimeout(id)
  }, [last?.id])
  const activity =
    ears.state === 'hearing'
      ? 'listening'
      : audio.playing || performance.talking
        ? 'speaking'
        : lookAt
          ? 'guiding'
          : pending
            ? 'thinking'
            : listening
              ? 'listening'
              : emotion === 'happy'
                ? 'reporting'
                : 'idle'

  // --- Words from the user --------------------------------------------------
  const { write, subscribe, snapshot } = draftStore
  const drafts = useSyncExternalStore(subscribe, snapshot)
  const draft = drafts[slot]
  const text = draft?.text ?? ''
  const refs = draft?.refs ?? []
  const viewed = useRef<{ slot: string; anchor: string } | undefined>(undefined)
  const input = useRef<HTMLTextAreaElement>(null)
  const inputOutside = useRef<HTMLTextAreaElement>(null)
  const edit = (value: string) =>
    write((all) => ({ ...all, [slot]: { text: value, refs: all[slot]?.refs ?? [] } }))
  const files = useCompanionFiles(slot, refs, input, () =>
    write((all) => {
      const before = all[slot]
      if (!before?.sending && !before?.retryId) return all
      return { ...all, [slot]: { text: before.text, refs: before.refs } }
    })
  )
  const opening = drafts['']
  useEffect(() => {
    if (!first || !opening?.text) return
    write((all) =>
      all[''] !== opening ? all : { ...all, [first]: all[first] ?? opening, '': { text: '', refs: [] } }
    )
  }, [first, opening, write])
  useLayoutEffect(() => {
    for (const box of [input.current, inputOutside.current]) {
      if (!box) continue
      box.style.height = 'auto'
      box.style.height = Math.min(box.scrollHeight, 132) + 'px'
    }
  }, [text, outside.place])
  const disabled = !writable || display.busy
  function submit(said?: string, previous?: Line['retry'], handsOff?: boolean) {
    const spoken = said !== undefined
    const retry =
      previous ??
      (!spoken && draft?.retryId
        ? lines.findLast((l) => l.retry?.id === draft.retryId)?.retry
        : undefined)
    const body = retry?.text ?? (said ?? text).trim()
    if (!body || disabled || (!previous && files.pending)) return
    performance.clear()
    if (!muted) void enableAudio().catch(() => {})
    // A waiting question takes the next words as its answer.
    if (waits && doing && !retry) {
      if (!spoken) edit('')
      const choice = waits.options.find((o) => o.label === body)?.id ?? body
      if (waits.kind === 'question')
        return void answer(slot, doing.id, waits, choice).catch(() =>
          notify(tr("Couldn't pass on the answer."))
        )
    }
    const target = viewed.current
    const { subject, ids } =
      retry ?? questionTargets(section, refs, target?.slot === slot ? target.anchor : undefined, !!p)
    if (ids.length > maxRefs)
      return notify(tr('Up to {maxRefs} at a time, including what is open.', { maxRefs }))
    const id = retry?.id ?? crypto.randomUUID()
    const owns = !spoken && (!previous || draft?.retryId === previous.id)
    if (!retry) viewed.current = undefined
    if (owns || (spoken && refs.length)) {
      const attached = refs.filter((r) => ids.includes(r.id))
      write((all) => ({
        ...all,
        [slot]: {
          text: owns ? '' : (all[slot]?.text ?? ''),
          refs: refs.filter((r) => !attached.includes(r)),
          ...(owns ? { sending: { id, refs: attached } } : {})
        }
      }))
    }
    void ask(retry?.project ?? p ?? '', body, ids, {
      id,
      retry: !!retry,
      handsOff,
      subject,
      delegation: retry?.delegation
    }).then((ok) => {
      if (!owns) return
      write((all) => {
        const now = all[slot]
        if (now?.sending?.id !== id) return all
        return {
          ...all,
          [slot]: ok ? { text: '', refs: now.refs } : { text: instructionLabel(body), refs, retryId: id }
        }
      })
    })
  }
  // Words that cannot go out here and now wait in the bar instead of vanishing.
  send.current = (said, place, handsOff) =>
    place !== slot || disabled || files.pending
      ? edit(text ? text.trimEnd() + ' ' + said : said)
      : submit(said, undefined, handsOff)
  // Something on the canvas asked for more, such as a branch of a research map.
  useEffect(() => {
    const say = (e: Event) => send.current((e as CustomEvent<string>).detail, slot)
    window.addEventListener('aibo:say', say)
    return () => window.removeEventListener('aibo:say', say)
  }, [slot])
  /** Without one that is meant it is for everything Aibo is at. */
  function stop(id?: string) {
    if (!id) performance.clear()
    if (!p || !(pending || atWork)) return
    // It takes a moment until all of it is over, and what was pressed shows before that.
    void stopMaking(client, companion, id).then(
      (heard) => heard && performance.say({ text: tr('Stopped.'), silent: true })
    )
  }
  // The voice is put away when nobody has spoken for a while. It wakes as soon as someone is about to.
  const wakeVoice = useCallback(() => {
    if (localReview && voice.engine && engineSpeaks(style.language) && !muted)
      void engine('prepare').catch(() => {})
  }, [engine, voice.engine, style.language, muted])
  // The first word should not wait for a process to start.
  useEffect(() => {
    if (!p || !writable || !localReview) return
    const timer = setTimeout(() => {
      void client.request(companion, post({ action: 'warm' })).catch(() => {})
      wakeVoice()
    }, 800)
    return () => clearTimeout(timer)
    // Also when another agent was chosen, so that it is as ready as the one before.
  }, [client, companion, p, writable, wakeVoice, pc.engine])

  // --- What is on stage -----------------------------------------------------
  const log = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLElement>(null)
  // Someone working by keyboard is handed the next control when one disappears.
  const keyed = useRef(false)
  const passes = useCallback(
    (button: HTMLButtonElement | null) => () => {
      if (button === document.activeElement) input.current?.focus()
    },
    []
  )
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [open, lines.length])
  useEffect(() => {
    if (!open) return
    const key = (e: KeyboardEvent) => {
      // Beside the work it only answers its own Escape. Over the work it goes first.
      const mine = stage.current?.contains(document.activeElement) || innerWidth <= 700
      if (e.key !== 'Escape' || !mine) return
      e.preventDefault()
      e.stopPropagation()
      toggle(undefined)
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [open])
  const { line } = performance
  const foreign = style.language !== language()
  const { main, under } = line ? subtitle(line, style) : { main: '' }
  // Someone who only reads still sees the answer, even with subtitles off.
  const captions = style.subtitles !== 'off' || !!line?.silent
  const alone = localReview && !!pc.status && !connected(pc.status)
  // Without an agent there is one thing to do, and one button for it.
  const results =
    !pending && last && !last.mine
      ? last.links?.filter((l) => !(alone && l.kind === 'settings' && l.page === 'brain'))
      : undefined
  const fault = !pending && last?.error ? last : undefined
  const seat = useSeat()
  const shown = pc.status?.settings.portraitVisible ?? true
  // On the board Aibo stands in front of the canvas. The pointer goes through,
  // and whatever it reaches for behind Aibo shows.
  useEffect(() => {
    const el = stage.current!
    const move = (e: PointerEvent) => {
      const r = el.querySelector('.st-figure')?.getBoundingClientRect()
      const near =
        !!r &&
        e.clientX > r.left &&
        e.clientX < r.right &&
        e.clientY > r.top &&
        e.clientY < r.bottom &&
        !el.contains(e.target as Node)
      el.toggleAttribute('data-peek', near)
    }
    // A file on its way may be meant for Aibo, so then Aibo can be hit.
    const carry = (e: DragEvent) =>
      el.toggleAttribute('data-carry', e.type === 'dragenter' || e.type === 'dragover')
    const leave = () => el.removeAttribute('data-peek')
    window.addEventListener('pointermove', move)
    document.documentElement.addEventListener('pointerleave', leave)
    for (const name of ['dragenter', 'dragover', 'dragend', 'drop'] as const)
      window.addEventListener(name, carry, true)
    return () => {
      window.removeEventListener('pointermove', move)
      document.documentElement.removeEventListener('pointerleave', leave)
      for (const name of ['dragenter', 'dragover', 'dragend', 'drop'] as const)
        window.removeEventListener(name, carry, true)
    }
  }, [])

  function hush() {
    if (!muted) audio.stop()
    else void enableAudio().catch(() => {})
    localStorage.setItem('aibo-muted', muted ? '0' : '1')
    mute(!muted)
  }

  // --- What she says and where one answers, here and outside her window ------
  const words = (out = false) => (
    <>
      {requests?.map((request) => (
        <ReadPrompt key={request.frame.id} request={request} />
      ))}
      {captions && line && (
        <div className="st-subtitle" key={line.text} role="status">
          <span>{unbroken(main)}</span>
          {under && (
            <small lang={style.language} aria-hidden="true">
              {unbroken(under)}
            </small>
          )}
        </div>
      )}
      {fault && (
        <div className="st-fault" role="alert">
          <span>{fault.recovery?.reason ?? fault.text}</span>
          {fault.retry && (
            <button disabled={disabled} onClick={() => submit(undefined, fault.retry)}>
              {tr('Send again')}
            </button>
          )}
          {fault.recovery && (
            <>
              <button disabled={disabled || !fault.recovery.online} onClick={fault.recovery.retry}>
                {tr('Send again')}
              </button>
              <button onClick={fault.recovery.dismiss}>{tr('Close')}</button>
            </>
          )}
        </div>
      )}
      {hand && p && (
        <HandCard
          workspaceId={workspace.id}
          project={p}
          area={area}
          hand={hand}
          front={out ? outside.front : undefined}
        />
      )}
      {question && (
        <Ask
          key={question.id}
          frame={question}
          answer={(value) =>
            void answer(slot, waits && doing?.id, question, value).catch(() =>
              notify(tr("Couldn't pass on the answer."))
            )
          }
        />
      )}
      {alone && !pending && !out && <ConnectAgent />}
      {!question && doing && <Working doing={doing} />}
      <div className="st-ways">
        {told(out)
          .slice(0, beside)
          .map((making) => (
            <Beside
              key={making.id}
              making={making}
              stop={() => stop(making.id)}
              visit={(link) => {
                if (out) outside.front()
                visit(link)
              }}
            />
          ))}
        {told(out).length > beside && <span className="st-more">+{told(out).length - beside}</span>}
        {!out && back}
        {!!results?.length && !pending && (
          <Results
            links={results.slice(0, 4)}
            visit={(link) => {
              if (out) outside.front()
              visit(link)
            }}
          />
        )}
      </div>
    </>
  )
  const trouble = ears.problem && (
    <div className="st-fault" role="alert">
      {ears.problem === 'permission'
        ? tr("Can't use the microphone. Check that it's connected and allowed.")
        : tr("Couldn't make out what you just said.")}
    </div>
  )
  const bar = (out = false) => (
    <div
      className="st-bar"
      data-ears={ears.state}
      ref={out === !!outside.place ? (ears.level as React.RefObject<HTMLDivElement>) : undefined}
    >
      <button
        className="st-mic"
        title={listening ? tr('Turn microphone off') : tr('Talk by voice')}
        aria-label={listening ? tr('Turn microphone off') : tr('Voice input')}
        aria-pressed={listening}
        disabled={disabled || joining || ears.state === 'opening'}
        onClick={() => void microphone()}
      >
        {joining || ears.state === 'opening' ? <LoaderCircle className="st-spin" /> : <Mic />}
      </button>
      <textarea
        ref={out ? inputOutside : input}
        onPointerDown={out ? writes : undefined}
        rows={1}
        aria-label={tr('Talk to Aibo')}
        data-aibo-composer=""
        maxLength={32768}
        disabled={disabled}
        value={text}
        onChange={(e) => edit(e.target.value)}
        onFocus={wakeVoice}
        placeholder={
          joining
            ? tr('Turning on the voice')
            : ears.state === 'hearing'
              ? tr('Listening')
              : ears.state === 'writing'
                ? tr('Writing it down')
                : listening
                  ? tr('Just talk')
                  : question?.kind === 'question'
                    ? tr('Answer differently')
                    : tr('Say something')
        }
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            submit()
          }
        }}
      />
      {!out && files.button}
      {text.trim() ? (
        <button
          key="send"
          ref={passes}
          className="st-send"
          title={tr('Send')}
          aria-label={tr('Send question')}
          disabled={disabled || files.pending}
          onClick={() => submit()}
        >
          <ArrowUp />
        </button>
      ) : (
        (pending || atWork || performance.talking) && (
          <button
            key="stop"
            ref={passes}
            className="st-stop"
            title={tr('Stop')}
            aria-label={tr('Stop')}
            onClick={() => stop()}
          >
            <i />
          </button>
        )
      )}
    </div>
  )
  const mood = pending && !performance.talking ? 'thinking' : emotion

  return (
    <aside
      ref={stage}
      {...files.panel}
      className="d-assistant st"
      data-activity={activity}
      data-open={open}
      data-away={outside.shown || undefined}
      data-at={seat.at}
      data-hidden={shown ? undefined : ''}
      aria-label={name}
      data-testid="right-amadeus-panel"
    >
      {open === 'settings' && (
        <div
          className="st-sheet"
          role="dialog"
          aria-label={tr('Voice and subtitles')}
          data-aibo-web-overlay=""
        >
          <label>{tr('Spoken language')}</label>
          <Pick
            label={tr('Spoken language')}
            value={style.language}
            options={voices}
            change={(language) => void restyle({ ...style, language })}
          />
          <label>{tr('Subtitles')}</label>
          {foreign ? (
            <Pick
              label={tr('Subtitles')}
              value={style.subtitles}
              options={{
                both: tr('Both'),
                translated: voices[language()],
                original: tr('Original'),
                off: tr('None')
              }}
              change={(subtitles) => void restyle({ ...style, subtitles })}
            />
          ) : (
            <Pick
              label={tr('Subtitles')}
              value={style.subtitles === 'off' ? 'off' : 'both'}
              options={{ both: tr('Show'), off: tr('None') }}
              change={(subtitles) => void restyle({ ...style, subtitles })}
            />
          )}
          <label>{tr('Size')}</label>
          <Pick
            label={tr('Size')}
            value={sizeOf(seat.width)}
            options={{ small: tr('Smaller'), medium: tr('Normal'), large: tr('Larger') }}
            change={(size: Size) => sit({ width: sizes[size] })}
          />
          <label>{tr('Place')}</label>
          <Pick
            label={tr('Place')}
            value={seat.at}
            options={{ bottom: tr('Lower right'), top: tr('Upper right') }}
            change={(at) => sit({ at })}
          />
          {window.aiboOutside && (
            <>
              <label>{tr('Step outside the window')}</label>
              <Pick
                label={tr('Step outside the window')}
                value={outside.comes}
                options={{ work: tr('While working'), always: tr('Always'), never: tr('Never') }}
                change={(comes: Comes) => outside.choose(comes)}
              />
            </>
          )}
          {joining ? (
            <p>
              <LoaderCircle className="st-spin" /> {tr('Turning on the voice')}
            </p>
          ) : (
            voice.speaks === false && (
              <button className="st-row" onClick={() => void connect()}>
                {tr('Find voices on this PC')}
              </button>
            )
          )}
          <button className="st-row" onClick={() => go('studio')}>
            {tr('Change character')}
          </button>
          <button
            className="st-row"
            onClick={() => {
              toggle(undefined)
              pc.open()
            }}
          >
            {tr('All settings')}
          </button>
        </div>
      )}

      <div className="st-foot">
        <div className="st-say">
          {open === 'history' && (
            <div className="st-history" data-aibo-web-overlay="">
              <div className="d-discussion" role="log" ref={log} tabIndex={0}>
                {display.error && (
                  <button className="d-history-error" onClick={display.reload}>
                    {tr('Load again')}
                  </button>
                )}
                {lines.map((l, i) => (
                  <Fragment key={l.id}>
                    {days[i] && <h3 className="st-day">{days[i]}</h3>}
                    <div className={'d-message' + (l.mine ? ' d-mine' : '')}>
                      {l.mine ? (
                        <div className="d-spoken">{l.text}</div>
                      ) : l.restricted ? (
                        <p className="st-quiet">{l.text}</p>
                      ) : (
                        <Said text={l.text} />
                      )}
                      {!!l.links?.length && (
                        <Results
                          links={l.links}
                          visit={(link) => {
                            // Over the work, the history must not hide what was just opened.
                            if (innerWidth <= 700) toggle(undefined)
                            visit(link)
                          }}
                        />
                      )}
                      {l.trail && <Way trail={l.trail} visit={revisit} />}
                      {l.anchorId && p && (
                        <button
                          onClick={() => {
                            viewed.current = { slot, anchor: l.anchorId! }
                            focus(p, l.anchorId)
                          }}
                        >
                          {tr('See session')}
                        </button>
                      )}
                    </div>
                  </Fragment>
                ))}
                {!lines.length && <p className="st-quiet">{tr('No conversations yet')}</p>}
              </div>
              {display.canClear && (
                <button
                  className="st-clear"
                  title={tr('Clear conversation')}
                  aria-label={tr('Clear conversation')}
                  disabled={pending || disabled || display.clearing}
                  onClick={(e) => {
                    keyed.current = !e.detail
                    void display.clear()
                  }}
                >
                  <Trash2 />
                </button>
              )}
              {display.undo && (
                <div className="st-undo" role="status">
                  {tr('Cleared ')}
                  <button
                    ref={(el) => {
                      if (el && keyed.current) el.focus()
                    }}
                    onClick={() => {
                      void display.undo?.()
                      if (keyed.current) log.current?.focus()
                      keyed.current = false
                    }}
                  >
                    {tr('Undo')}
                  </button>
                </div>
              )}
            </div>
          )}

          {words()}
        </div>
        <div className="st-figure">
          {!shown ? null : character ? (
            <Portrait
              workspaceId={workspace.id}
              character={character}
              crop={pc.status?.settings.portraitCrop ?? 'bust'}
              frame={audio.frame}
              lookAt={lookAt}
              activity={activity}
              emotion={mood}
              className="st-portrait"
            />
          ) : (
            <button className="st-portrait st-nobody" onClick={() => go('studio')}>
              {tr('Choose character')}
            </button>
          )}
          <div className="st-tools">
            <button
              className="st-earlier"
              title={tr('Earlier talk')}
              aria-label={tr('Earlier talk')}
              aria-pressed={open === 'history'}
              onClick={() => toggle(open === 'history' ? undefined : 'history')}
            >
              <History />
            </button>
            <button
              title={muted ? tr('Sound on') : tr('Sound off')}
              aria-label={tr('Volume')}
              aria-pressed={!muted}
              onClick={hush}
            >
              {muted ? <VolumeX /> : <Volume2 />}
            </button>
            <button
              title={tr('Voice and subtitles')}
              aria-label={tr('Voice and subtitles')}
              aria-pressed={open === 'settings'}
              onClick={() => toggle(open === 'settings' ? undefined : 'settings')}
            >
              <Settings2 />
            </button>
          </div>
        </div>
        {(refs.length > 0 || files.pending) && (
          <div className="st-refs" aria-live="polite">
            {files.rows}
            {refs.map((r) => (
              <span key={r.id}>
                <button onClick={() => focus(p!, r.id)} className="d-truncate">
                  {r.title}
                </button>
                <button
                  aria-label={tr('Stop referring to {title}', { title: r.title })}
                  onClick={() =>
                    chooseRefs(
                      p!,
                      refs.filter((t) => t.id !== r.id)
                    )
                  }
                >
                  <X />
                </button>
              </span>
            ))}
          </div>
        )}
        {trouble}
        {bar()}
      </div>
      {outside.place &&
        createPortal(
          <aside
            className="d-assistant st"
            data-activity={activity}
            data-hidden={shown && character ? undefined : ''}
            data-shown={outside.shown || undefined}
            aria-label={name}
            style={{ '--figure': Math.min(330, seat.width * 1.2) + 'px' } as React.CSSProperties}
          >
            <div className="st-foot">
              <div className="st-say">{words(true)}</div>
              <div className="st-figure">
                {shown && character && (
                  <Portrait
                    workspaceId={workspace.id}
                    character={character}
                    crop="bust"
                    frame={audio.frame}
                    activity={activity}
                    emotion={mood}
                    paused={!outside.shown}
                    className="st-portrait"
                  />
                )}
                <Hold />
                <div className="st-tools">
                  <button
                    title={tr("Open Aibo's window")}
                    aria-label={tr("Open Aibo's window")}
                    onClick={outside.front}
                  >
                    <AppWindow />
                  </button>
                  <button
                    title={muted ? tr('Sound on') : tr('Sound off')}
                    aria-label={tr('Volume')}
                    aria-pressed={!muted}
                    onClick={hush}
                  >
                    {muted ? <VolumeX /> : <Volume2 />}
                  </button>
                  <button
                    title={tr('Send back in')}
                    aria-label={tr('Send back in')}
                    onClick={() => {
                      if (listening) cover()
                      outside.dismiss()
                    }}
                  >
                    <X />
                  </button>
                </div>
              </div>
              {trouble}
              {bar(true)}
            </div>
          </aside>,
          outside.place
        )}
    </aside>
  )
}

export function Results({ links, visit }: { links: Lead[]; visit: (l: Lead) => void }) {
  return (
    <div className="d-assistant-results">
      {links.map((link, i) => (
        <button key={i} title={link.label} data-result={link.kind} onClick={() => visit(link)}>
          <LinkIcon kind={link.kind} />
          <span className="d-truncate">{link.label}</span>
        </button>
      ))}
    </div>
  )
}
