import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import {
  ArrowUp,
  CircleDot,
  FileText,
  FolderClosed,
  Globe,
  Hash,
  LayoutGrid,
  MessageSquare,
  Mic,
  MousePointer2,
  Newspaper,
  Pencil,
  Plus,
  Search,
  Square,
  SquareTerminal,
  X
} from 'lucide-react'
import {
  askDetail,
  askTitle,
  HandSight,
  Portrait,
  projectPath,
  subtitle,
  typedWords,
  unbroken,
  underWay,
  type HandNow,
  type ReadRequest
} from '@aibo/client'
import type { AssistantLink, BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { failure, useHost, useLatest, type Subject } from './host'
import { Lines } from './making'
import { Mark } from './mark'
import { plainPicture } from './picture'
import type { Ask, Talk, Turn } from './talk'
import type { Voice } from './voice'

const steps = {
  search: Search,
  page: Globe,
  read: FileText,
  edit: Pencil,
  run: SquareTerminal,
  app: LayoutGrid,
  hand: MousePointer2
}
const links: Partial<Record<AssistantLink['kind'], typeof FileText>> = {
  issue: CircleDot,
  channel: Hash,
  thread: MessageSquare,
  document: FileText,
  report: Newspaper,
  project: FolderClosed
}
const plain = (label: string) => label.replace(/^https?:\/\/(www\.)?/, '')

/** She stands behind everything. The places of the app slide up in front of her. */
export function Figure({
  view,
  voice,
  turn,
  onFace
}: {
  view: 'whole' | 'face' | 'away'
  voice: Voice
  turn?: Turn
  onFace: (picture: string) => void
}) {
  const { workspace, character } = useHost()
  const { audio, performance, ears, listening } = voice
  const box = useRef<HTMLDivElement>(null)
  const taken = useRef<string>(undefined)
  const speaking = audio.playing || performance.talking
  const activity =
    ears.state === 'hearing'
      ? 'listening'
      : speaking
        ? 'speaking'
        : turn
          ? 'thinking'
          : listening
            ? 'listening'
            : 'idle'
  // Her voice moves the light behind her.
  useEffect(() => {
    box.current?.style.setProperty('--voice', String(audio.frame?.rms ?? 0))
  }, [audio.frame])
  /** Her face for the button that leads back to her. */
  function picture() {
    const id = character?.id
    const canvas = box.current?.querySelector('canvas')
    if (!id || !canvas || taken.current === id) return
    const small = document.createElement('canvas')
    small.width = small.height = 132
    const { width: w, height: h } = canvas
    const side = Math.min(w, h * 0.36)
    small.getContext('2d')!.drawImage(canvas, (w - side) / 2, h * 0.13, side, side, 0, 0, 132, 132)
    taken.current = id
    onFace(small.toDataURL('image/png'))
  }
  return (
    <div className="figure" ref={box} data-view={view} data-activity={activity}>
      <i className="light" />
      {character ? (
        <Portrait
          workspaceId={workspace.id}
          character={character}
          crop="stage"
          frame={audio.frame}
          activity={activity}
          emotion={turn && !speaking ? 'thinking' : 'neutral'}
          paused={view === 'away'}
          rate={activity === 'idle' ? 30 : undefined}
          onStats={picture}
          className="portrait"
        />
      ) : (
        <div className="nobody">
          <Mark calm />
          <p>{tr('Choose a character in the character studio on your PC')}</p>
        </div>
      )}
    </div>
  )
}

export function Subtitle({ voice, open }: { voice: Voice; open: () => void }) {
  const { style, performance } = voice
  const { line } = performance
  if (!line) return null
  // Someone who only reads still sees the answer, even with subtitles off.
  if (style.subtitles === 'off' && !line.silent) return null
  const { main, under } = subtitle(line, style)
  return (
    <button className="subtitle" key={line.text} onClick={open} title={tr('Earlier talk')}>
      <span role="status">{unbroken(main)}</span>
      {under && (
        <small lang={style.language} aria-hidden="true">
          {unbroken(under)}
        </small>
      )}
    </button>
  )
}

export function AskCard({
  ask,
  about,
  here,
  answer
}: {
  ask: Pick<Ask, 'id' | 'kind' | 'title' | 'detail' | 'code' | 'quote' | 'options'>
  about?: string
  /** Leads to where the person can do it themself. */
  here?: () => void
  answer: (value: string) => void
}) {
  const title = askTitle(ask)
  const Detail = askDetail(ask)
  return (
    <div className="card ask" role="group" aria-label={title} data-kind={ask.kind}>
      {about && <small>{about}</small>}
      <b>{title}</b>
      {ask.detail && <Detail>{ask.detail}</Detail>}
      <div className="choices">
        {here && (
          <button className="here" onClick={here}>
            {tr('Do it here')}
          </button>
        )}
        {ask.options.map((o) => (
          <button key={o.id} onClick={() => answer(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Whether something of the person's own may go to the model she thinks with. */
export function Permit({
  request: { frame, status, decide },
  about
}: {
  request: Pick<ReadRequest, 'frame' | 'status' | 'decide'>
  about?: string
}) {
  const [model] = frame.provider.split(' · ')
  return (
    <div className="card ask" role="group" aria-label={tr('Show it?')} aria-busy={status === 'sending'}>
      {about && <small>{about}</small>}
      <small>{frame.subject}</small>
      <b>{tr('Show it to {model}?', { model })}</b>
      {status === 'failed' && (
        <small role="alert">{tr("Couldn't pass it on. Please choose again.")}</small>
      )}
      <div className="choices">
        <button onClick={() => decide('once')}>{tr('Just this once')}</button>
        <button onClick={() => decide('allow')}>{tr('From now on too')}</button>
        <button onClick={() => decide('skip')}>{tr('No')}</button>
      </div>
    </div>
  )
}

export function Steps({ steps: all }: { steps: Turn['steps'] }) {
  return (
    <ol aria-label={tr('What was done so far')}>
      {all.slice(-7).map((s) => {
        const Icon = steps[s.kind]
        return (
          <li key={s.id} data-now={!s.done || undefined} data-failed={s.failed}>
            <Icon />
            <span>{plain(s.label)}</span>
          </li>
        )
      })}
    </ol>
  )
}
/** What she is doing now. A touch shows the steps before it. */
export function Working({ turn, stop }: { turn: Turn; stop: () => void }) {
  const [all, show] = useState(false)
  const step = turn.steps.findLast((s) => !s.done) ?? turn.steps.at(-1)
  const Icon = step && steps[step.kind]
  return (
    <div className="doing" data-all={all || undefined}>
      {all && <Steps steps={turn.steps} />}
      <div>
        <button
          className="doing-now"
          role="status"
          disabled={!step}
          aria-expanded={step ? all : undefined}
          aria-label={step ? undefined : tr('Thinking about it')}
          onClick={() => show(!all)}
        >
          {Icon ? (
            <>
              <Icon />
              <span>{plain(step.label)}</span>
              {turn.steps.length > 1 && <small>{turn.steps.length}</small>}
            </>
          ) : (
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
          )}
        </button>
        <button className="stop" aria-label={tr('Stop here')} onClick={stop}>
          <Square />
        </button>
      </div>
    </div>
  )
}

export function Results({ links: found }: { links: AssistantLink[] }) {
  const { show } = useHost()
  return (
    <div className="results">
      {found.slice(0, 4).map((link, i) => {
        const Icon = links[link.kind] ?? LayoutGrid
        return (
          <button key={i} onClick={() => show(link)}>
            <Icon />
            <span>{link.label}</span>
          </button>
        )
      })}
    </div>
  )
}

/** What she has in hand on the PC, close to where her hand is. A touch shows all of it. */
function HandCard({ hand }: { hand: HandNow }) {
  const { workspace, projectId, push } = useHost()
  if (!projectId) return null
  return (
    <button
      className="sight"
      aria-label={tr('{title}, view larger', { title: hand.title })}
      onClick={() => push({ at: 'hand' })}
    >
      <HandSight
        path={projectPath(workspace.id, projectId) + '/companion/sight'}
        pause={600}
        zoom={1.9}
        most={960}
      />
    </button>
  )
}

/** Everything she says and asks, above the place where people talk to her. */
export function Words({
  area,
  talk,
  voice,
  requests,
  quiet,
  results
}: {
  area: RefObject<HTMLDivElement | null>
  talk: Talk
  voice: Voice
  requests: ReadRequest[]
  /** Questions have a card of their own in the list that is open. */
  quiet: boolean
  results: boolean
}) {
  const { push, notify, projectId, network, route } = useHost()
  const { turn, answer, unsent, made } = talk
  const page = route.pages.at(-1)
  const hand = page?.at === 'hand' ? undefined : talk.hand
  const ask = quiet ? undefined : talk.asks[0]
  // Only what her own request asks takes the place of her words and of what she is doing. While
  // whoever makes something asks, the talk goes on.
  const own = turn?.asks.length ? ask : undefined
  const open = requests.find((r) => !made.some((one) => one.id === r.turn))
  const problem = voice.ears.problem
  const reasons: Record<string, string> = {
    lost: tr('Got no answer.'),
    companion_unavailable: tr('Connect an agent on the PC first.')
  }
  const fault = unsent
    ? network === 'online' && talk.linked
      ? tr("Couldn't send it.")
      : tr('It goes out once connected.')
    : answer?.failed
      ? (reasons[answer.failed] ?? tr("That didn't work."))
      : undefined
  return (
    <div className="words" ref={area}>
      {!own && !open && <Subtitle voice={voice} open={() => push({ at: 'talks' })} />}
      {!quiet && requests.map((r) => <Permit key={r.frame.id} request={r} />)}
      {hand && <HandCard hand={hand} />}
      {ask && (
        <AskCard
          key={ask.id}
          ask={ask}
          about={own ? undefined : made.find((one) => one.asks.includes(ask))?.title}
          here={ask.self && hand ? () => push({ at: 'hand', mine: true }) : undefined}
          answer={(value) => void talk.reply(ask, value).catch((e) => notify(failure(e)))}
        />
      )}
      {fault && (
        <div className="fault" role="alert">
          <span>{fault}</span>
          {unsent && <button onClick={talk.resend}>{tr('Send again')}</button>}
          <button aria-label={tr('Close')} onClick={talk.forget}>
            <X />
          </button>
        </div>
      )}
      {problem && (
        <div className="fault" role="alert">
          <span>
            {problem === 'permission'
              ? tr("Can't use the microphone. Allow it in the settings.")
              : tr("Couldn't make out what you just said.")}
          </span>
        </div>
      )}
      <Lines
        all={made.filter((one) => underWay(one) && !(page?.at === 'making' && page.id === one.id))}
        stop={talk.stopOne}
      />
      {turn && !own && !open && <Working turn={turn} stop={talk.stop} />}
      {!turn && results && !!answer?.links.length && projectId && <Results links={answer.links} />}
    </div>
  )
}

type Attached = { id: string; name: string; picture?: string; card?: string; failed?: boolean }
/** One line to her: a picture or a file, words, or the microphone. */
export function Capsule({
  voice,
  subject,
  input,
  draft
}: {
  voice: Voice
  subject?: Subject
  input: RefObject<HTMLTextAreaElement | null>
  /** Words put after what stands there, for the person to go on from. */
  draft?: { text: string }
}) {
  const { say, client, workspace, projectId, notify, character, user } = useHost()
  // Each conversation has words of its own, as on the PC.
  const [store] = useState(() => typedWords(user.id + ':' + workspace.id))
  const [words, keep] = useState(store.read)
  const slot = projectId ?? ''
  const text = words[slot] ?? ''
  const write = useCallback(
    (next: string | ((typed: string) => string)) =>
      keep((all) => ({ ...all, [slot]: typeof next === 'string' ? next : next(all[slot] ?? '') })),
    [slot]
  )
  useEffect(() => store.keep(words), [store, words])
  const written = useLatest(write)
  useEffect(() => {
    if (!draft) return
    written.current((typed) => (typed.trim() ? typed.trimEnd() + ' ' + draft.text : draft.text))
  }, [draft, written])
  const [files, attach] = useState<Attached[]>([])
  const picker = useRef<HTMLInputElement>(null)
  const { ears, listening, microphone, performance } = voice
  const waiting = files.some((f) => !f.card && !f.failed)
  const ready = !!text.trim() || files.some((f) => f.card)
  const name = character?.manifest.displayName ?? tr('Aibo')
  useEffect(() => {
    const box = input.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = Math.min(box.scrollHeight, 118) + 'px'
  }, [text, input])
  function submit() {
    if (!ready || waiting) return
    performance.clear()
    const ids = files.flatMap((f) => (f.card ? [f.card] : []))
    say(text.trim() || tr('Look at this'), {
      label: '',
      ...subject,
      ...(ids.length ? { subject: undefined, ids: [...(subject?.ids ?? []), ...ids] } : {})
    })
    write('')
    attach([])
    for (const { picture } of files) if (picture) URL.revokeObjectURL(picture)
    input.current?.blur()
  }
  async function add(list: FileList | null) {
    if (!projectId || !list) return
    for (const file of Array.from(list).slice(0, 8)) {
      const id = crypto.randomUUID()
      const change = (patch: Partial<Attached>) =>
        attach((all) => all.map((f) => (f.id === id ? { ...f, ...patch } : f)))
      const picture = file.type.startsWith('image/') ? URL.createObjectURL(file) : undefined
      attach((all) => [...all, { id, name: file.name, picture }])
      plainPicture(file)
        .then((file) => {
          const form = new FormData()
          form.set('file', file)
          return client.request<BoardCard>(
            projectPath(workspace.id, projectId) + '/companion-files?requestId=' + id,
            { method: 'POST', body: form }
          )
        })
        .then(
          (card) => change({ card: card.id }),
          (error) => {
            change({ failed: true })
            notify(failure(error))
          }
        )
    }
  }
  return (
    <div className="capsule" data-ears={ears.state}>
      {!!files.length && (
        <ul className="attached">
          {files.map((f) => (
            <li
              key={f.id}
              data-picture={!!f.picture || undefined}
              data-wait={(!f.card && !f.failed) || undefined}
              data-failed={f.failed}
            >
              {f.picture ? <img src={f.picture} alt={f.name} /> : <span>{f.name}</span>}
              <button
                aria-label={tr('Leave out {name}', { name: f.name })}
                onClick={() => {
                  if (f.picture) URL.revokeObjectURL(f.picture)
                  attach((all) => all.filter((x) => x.id !== f.id))
                }}
              >
                <X />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            void add(e.target.files)
            e.target.value = ''
          }}
        />
        <button
          type="button"
          className="round"
          aria-label={tr('Show a photo or file')}
          disabled={!projectId}
          onClick={() => picker.current?.click()}
        >
          <Plus />
        </button>
        <textarea
          ref={input}
          rows={1}
          value={text}
          aria-label={tr('Talk to {name}', { name })}
          placeholder={
            listening
              ? ears.state === 'opening'
                ? tr('Turning on the microphone')
                : tr('Listening')
              : subject?.label
                ? tr('Talk about {label}', { label: subject.label })
                : tr('Say something')
          }
          enterKeyHint="send"
          onChange={(e) => write(e.target.value)}
          onPaste={(e) => {
            if (!e.clipboardData.files.length) return
            e.preventDefault()
            void add(e.clipboardData.files)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            submit()
          }}
        />
        {ready ? (
          <button className="round send" aria-label={tr('Send')} disabled={waiting}>
            <ArrowUp />
          </button>
        ) : (
          <button
            type="button"
            className="round mic"
            aria-label={listening ? tr('Turn microphone off') : tr('Turn microphone on')}
            aria-pressed={listening}
            ref={ears.level as RefObject<HTMLButtonElement | null>}
            style={{ '--level': 0 } as CSSProperties}
            onClick={() => void microphone()}
          >
            <Mic />
          </button>
        )}
      </form>
    </div>
  )
}
