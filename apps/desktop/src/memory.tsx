import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import {
  Archive,
  ArrowLeft,
  ArrowUpRight,
  Brain,
  CalendarDays,
  ChevronDown,
  FolderOpen,
  Moon,
  PencilLine,
  Plus,
  Search,
  Trash2,
  X
} from 'lucide-react'
import {
  dayName,
  evidenceOf,
  memoryKinds,
  memoryText,
  post,
  restingLine,
  skillName,
  type Evidence,
  type Memory,
  type MemoryChange,
  type MemoryKind,
  type MemoryNight,
  type MemoryVault,
  type MorningQuestion
} from '@aibo/client'
import { useReportMarkdown } from '@aibo/work-ui'
import { tr } from '@aibo/words'
import { memoryGraph, type Dot, type Line } from './memory-graph'
import { Empty, Status, failure, hue, updated, useHost, useResource } from './shared'
import './memory.css'

/** A guess is hollow until somebody says that it is right. */
const Mark = ({ of: { kind, guess } }: { of: Pick<Memory, 'kind' | 'guess'> }) => (
  <i
    style={
      guess
        ? { boxShadow: 'inset 0 0 0 1.5px ' + memoryKinds[kind][1] }
        : { background: memoryKinds[kind][1] }
    }
  />
)
type Read = (entry: Evidence) => void

export function MemoryRoom() {
  const { root, client, run, notify, workspace } = useHost()
  const path = root + '/arcadia/vault'
  const vault = useResource<MemoryVault>(path, ['arcadia:question', 'aibo:reply'])
  const morning = useResource<MorningQuestion>(path + '/question', ['arcadia:question', 'aibo:reply'])
  const [query, search] = useState('')
  const [only, choose] = useState<MemoryKind>()
  const [title, open] = useState<string>()
  const [panel, show] = useState<'night' | 'days'>()
  const [record, read] = useState<{ entry: Evidence; from: HTMLElement }>()
  /** Where the person was before something opened, so that closing it leads back there. */
  const opener = useRef<HTMLElement>(undefined)
  const searching = useRef<HTMLInputElement>(null)
  const memories = vault.data?.memories
  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return (memories ?? [])
      .filter(
        (m) =>
          (!only || m.kind === only) &&
          words.every((w) =>
            (m.title + '\n' + m.body + '\n' + (m.project ?? '')).toLowerCase().includes(w)
          )
      )
      .sort((a, b) => b.updated.localeCompare(a.updated))
  }, [memories, query, only])
  const note = memories?.find((m) => m.title === title)
  const night = vault.data?.dreams.find((d) => d.changes.length)
  const question = morning.data?.text && !panel && !note ? morning.data : undefined

  function reload() {
    vault.reload()
    morning.reload()
  }
  // A question answered on the phone is gone here too.
  useEffect(() => {
    window.addEventListener('focus', morning.reload)
    return () => window.removeEventListener('focus', morning.reload)
  }, [morning.reload])
  function remember() {
    if (!note && !panel) opener.current = document.activeElement as HTMLElement
  }
  function openNote(name: string) {
    remember()
    read(undefined)
    show(undefined)
    open(name)
  }
  function toggle(which: 'night' | 'days') {
    opener.current = document.activeElement as HTMLElement
    read(undefined)
    show(panel === which ? undefined : which)
  }
  const readEntry: Read = (entry) => read({ entry, from: document.activeElement as HTMLElement })
  function back() {
    // What was pressed is shown again before it can take the focus.
    flushSync(() => read(undefined))
    record!.from.focus()
  }
  function close() {
    read(undefined)
    show(undefined)
    open(undefined)
    const before = opener.current
    if (before?.isConnected && before !== document.body) before.focus()
    else searching.current?.focus()
  }
  function archive(target: Memory) {
    close()
    searching.current?.focus()
    run(async () => {
      const { name } = await client.request<{ name: string }>(
        path + '/archive',
        post({ title: target.title })
      )
      reload()
      notify(tr('Forgot “{title}”.', { title: target.title }), () =>
        run(async () => {
          await client.request(path + '/restore', post({ name }))
          reload()
        })
      )
    })
  }
  function sleep() {
    run(async () => {
      await client.request(path + '/dream', post())
      reload()
    })
  }
  function settle(target: Memory, right: boolean) {
    run(async () => {
      const { name } = await client.request<{ name?: string }>(
        path + '/guess',
        post({ title: target.title, right })
      )
      reload()
      if (right) return
      close()
      searching.current?.focus()
      notify(tr("“{title}” won't be guessed again.", { title: target.title }), () =>
        run(async () => {
          await client.request(path + '/restore', post({ name }))
          reload()
        })
      )
    })
  }
  function decide(date: string, decision: 'accept' | 'dismiss') {
    searching.current?.focus()
    run(async () => {
      try {
        await client.request(path + '/question', post({ date, decision }))
      } finally {
        reload()
      }
    })
  }
  if (!vault.data) return <Status {...vault} />
  const { dreaming, dreams, days, resting } = vault.data
  return (
    <div
      className="mr"
      data-open={note || panel || record ? '' : undefined}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing || !(record || panel || note)) return
        e.preventDefault()
        if (record) back()
        else close()
      }}
    >
      {!memories!.length && (
        <Empty sign={<Brain />} title={tr('It fills up as you work together')}>
          <p>{tr('Every night Aibo keeps what is worth knowing the next day.')}</p>
        </Empty>
      )}
      {memories!.length > 0 && (
        <>
          <Map
            memories={memories!}
            shown={shown}
            filtered={!!query || !!only}
            chosen={title}
            covered={!!note || !!panel || !!record}
            asked={!!question && !record}
            open={openNote}
          />
          <aside className="mr-list" aria-label={tr('Memories')}>
            <label className="mr-search">
              <Search />
              <input
                ref={searching}
                type="search"
                aria-label={tr('Search memory')}
                placeholder={tr('Search memory')}
                value={query}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <div className="mr-kinds">
              {(Object.keys(memoryKinds) as MemoryKind[]).map((k) => (
                <button
                  key={k}
                  aria-pressed={only === k}
                  onClick={() => choose(only === k ? undefined : k)}
                >
                  <i style={{ background: memoryKinds[k][1] }} />
                  {memoryKinds[k][0]}
                </button>
              ))}
            </div>
            <div className="mr-rows">
              {shown.map((m) => (
                <button key={m.id} aria-current={m.title === title} onClick={() => openNote(m.title)}>
                  <Mark of={m} />
                  <span className="d-truncate">{m.title}</span>
                  {m.guess && <small>{tr('Guess')}</small>}
                </button>
              ))}
              {!shown.length && <p>{tr('Nothing')}</p>}
            </div>
          </aside>
        </>
      )}
      <div className="mr-tools">
        <button aria-expanded={panel === 'night'} onClick={() => toggle('night')}>
          <Moon />
          {dreaming
            ? tr('Sorting')
            : night
              ? tr('Overnight {count}', { count: night.changes.length })
              : tr('Overnight')}
        </button>
        <button
          aria-label={tr('Past records')}
          title={tr('Past records')}
          aria-expanded={panel === 'days'}
          onClick={() => toggle('days')}
        >
          <CalendarDays />
        </button>
        {window.aiboPC && (
          <button
            aria-label={tr('Open memory folder')}
            title={tr('Open memory folder (works in Obsidian too)')}
            onClick={() => void window.aiboPC!.revealLibrary('memory', workspace.id).catch(() => {})}
          >
            <FolderOpen />
          </button>
        )}
      </div>
      {question && (
        <Question
          question={question}
          hidden={!!record}
          read={readEntry}
          decide={(decision) => decide(question.date!, decision)}
        />
      )}
      {panel === 'night' && (
        <Panel label={tr('Sorted overnight')} hidden={!!record} close={close}>
          {resting && <p className="mr-resting">{restingLine(resting)}</p>}
          {dreams.map((d) => (
            <Night
              key={d.date}
              night={d}
              exists={(name) => memories!.some((m) => m.title === name)}
              open={openNote}
              read={readEntry}
              undo={() =>
                run(async () => {
                  await client.request(path + '/undo', post({ date: d.date }))
                  reload()
                }, tr('Undone.'))
              }
            />
          ))}
          <button className="mr-now" disabled={dreaming || !!resting} onClick={sleep}>
            <Moon />
            {dreaming ? tr('Sorting') : tr('Sort now')}
          </button>
        </Panel>
      )}
      {panel === 'days' && (
        <Panel label={tr('Past records')} close={close}>
          <Days path={path} days={days} />
        </Panel>
      )}
      {note && !panel && (
        <Panel key={note.id} label={note.title} hidden={!!record} close={close}>
          <Note
            note={note}
            all={memories!}
            open={openNote}
            read={readEntry}
            archive={() => archive(note)}
            settle={(right) => settle(note, right)}
            save={async (body) => {
              try {
                await client.request(path + '/note', updated('PUT', { title: note.title, body }))
                reload()
                return true
              } catch (e) {
                notify(failure(e))
                return false
              }
            }}
          />
        </Panel>
      )}
      {record && (
        <Panel label={tr('Past records')} close={close}>
          <button className="mr-back" onClick={back}>
            <ArrowLeft />
            {tr('Back')}
          </button>
          <Days path={path} days={days} at={record.entry} />
        </Panel>
      )}
    </div>
  )
}

/** It takes the focus as it opens. */
function Panel({
  label,
  hidden,
  close,
  children
}: {
  label: string
  hidden?: boolean
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => ref.current!.focus({ preventScroll: true }), [])
  return (
    <section ref={ref} tabIndex={-1} className="mr-panel" aria-label={label} hidden={hidden}>
      <button className="mr-close" aria-label={tr('Close')} onClick={close}>
        <X />
      </button>
      {children}
    </section>
  )
}

/** What something rests on. Each entry leads to its place in the record of that day. */
function Sources({ lines, read }: { lines: string[]; read: Read }) {
  const [all, more] = useState(false)
  const entries = evidenceOf(lines)
  if (!entries.length) return null
  return (
    <div className="mr-sources">
      <ol className="mr-seen" aria-label={tr('What it saw')}>
        {entries.slice(0, all ? entries.length : 5).map((entry) => (
          <li key={entry.line}>
            {entry.day ? (
              <button onClick={() => read(entry)}>
                <time dateTime={entry.day + 'T' + entry.time}>{dayName(entry.day)}</time>
                <span>{entry.words}</span>
              </button>
            ) : (
              <p>{entry.words}</p>
            )}
          </li>
        ))}
      </ol>
      {entries.length > 5 && (
        <button className="mr-more" aria-expanded={all} onClick={() => more(!all)}>
          {all ? tr('Show less') : tr('{count} more', { count: entries.length - 5 })}
        </button>
      )}
    </div>
  )
}

function Question({
  question,
  hidden,
  read,
  decide
}: {
  question: MorningQuestion
  hidden: boolean
  read: Read
  decide: (decision: 'accept' | 'dismiss') => void
}) {
  const [why, ask] = useState(false)
  const { text, body = '', was, seen = [] } = question
  const asked = useRef<HTMLDivElement>(null)
  // In a small window the reasons would open out of sight.
  useEffect(() => {
    const box = asked.current!
    const reasons = box.querySelector<HTMLElement>('.mr-sources')
    if (reasons) box.scrollTop = reasons.offsetTop - box.offsetTop
  }, [why])
  return (
    <div className="mr-question" role="group" aria-label={tr('Morning question')} hidden={hidden}>
      <div className="mr-asked" ref={asked}>
        <b>{text}</b>
        <p>{memoryText(body)}</p>
        {was && (
          <p className="mr-was">
            <small>{tr('So far')}</small>
            {memoryText(was)}
          </p>
        )}
        {why && <Sources lines={seen} read={read} />}
      </div>
      <div className="mr-answers">
        {seen.length > 0 && (
          <button className="mr-why" aria-expanded={why} onClick={() => ask(!why)}>
            {tr('Why?')}
          </button>
        )}
        <button onClick={() => decide('dismiss')}>{tr('No')}</button>
        <button className="d-primary" onClick={() => decide('accept')}>
          {tr('Yes, always')}
        </button>
      </div>
    </div>
  )
}

function Map({
  memories,
  shown,
  filtered,
  chosen,
  covered,
  asked,
  open
}: {
  memories: Memory[]
  shown: Memory[]
  filtered: boolean
  chosen?: string
  covered: boolean
  /** A question lies over the lower edge. */
  asked: boolean
  open: (title: string) => void
}) {
  const { projects: known } = useHost()
  const canvas = useRef<HTMLCanvasElement>(null)
  const graph = useRef<ReturnType<typeof memoryGraph> | undefined>(undefined)
  const act = useRef(open)
  act.current = open
  useEffect(() => {
    const made = (graph.current = memoryGraph(canvas.current!, { open: (id) => act.current(id) }))
    return () => made.destroy()
  }, [])
  // The dots settle in the room there is, so it is measured first.
  useEffect(() => {
    const box = canvas.current!.getBoundingClientRect()
    const panel = covered ? Math.min(400, box.width * 0.46) + 14 : 0
    graph.current?.room(246, panel, asked ? 150 : 0)
  }, [covered, asked])
  useEffect(() => {
    const names = new Set(memories.map((m) => m.title))
    const back = (t: string) => memories.filter((m) => m.links.includes(t)).length
    const projects = [...new Set(memories.flatMap((m) => m.project ?? []))]
    const ids = new globalThis.Map(known.map((project) => [project.name, project.id]))
    const dots: Dot[] = [
      ...projects.map((p) => ({
        id: 'project/' + p,
        label: p,
        colour: `oklch(0.42 0.075 ${hue(ids.get(p) ?? p)})`,
        size: 13,
        hub: true
      })),
      ...memories.map((m) => ({
        id: m.title,
        label: m.title,
        colour: memoryKinds[m.kind][1],
        hollow: m.guess,
        size: 5 + Math.min(6, Math.sqrt(m.times + 2 * back(m.title)))
      }))
    ]
    const lines: Line[] = memories.flatMap((m) => [
      ...m.links.filter((l) => names.has(l) && l !== m.title).map((l): Line => [m.title, l]),
      ...(m.project ? [['project/' + m.project, m.title] as Line] : [])
    ])
    graph.current?.show(dots, lines)
  }, [memories, known])
  useEffect(() => {
    const names = new Set(shown.map((m) => m.title))
    graph.current?.filter(filtered ? (id) => names.has(id) : undefined)
  }, [shown, filtered])
  useEffect(() => graph.current?.choose(chosen), [chosen])
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={tr('How {count} {count/memory/memories} connect', { count: memories.length })}
    />
  )
}

function Note({
  note,
  all,
  open,
  read,
  archive,
  settle,
  save
}: {
  note: Memory
  all: Memory[]
  open: (title: string) => void
  read: Read
  archive: () => void
  settle: (right: boolean) => void
  save: (body: string) => Promise<boolean>
}) {
  const [draft, edit] = useState<string>()
  const { content } = useReportMarkdown(memoryText(note.body))
  const names = new Set(all.map((m) => m.title))
  const linked = [
    ...new Set([
      ...note.links.filter((l) => names.has(l)),
      ...all.filter((m) => m.links.includes(note.title)).map((m) => m.title)
    ])
  ].filter((t) => t !== note.title)
  async function finish() {
    const text = draft?.trim()
    if (!text || text === note.body || (await save(text))) edit(undefined)
  }
  /** Leaves the text field. Its panel takes the focus, once the field is gone. */
  function leave(field: HTMLElement, then: () => void) {
    const panel = field.closest('section')!
    flushSync(then)
    panel.focus()
  }
  return (
    <>
      <h2>{note.title}</h2>
      <small>
        <Mark of={note} />
        {[memoryKinds[note.kind][0], note.guess && tr('Guess'), note.project, dayName(note.updated)]
          .filter(Boolean)
          .join(' · ')}
      </small>
      {(note.when || note.skill) && (
        <div className="mr-chips">
          {note.when && <span>{note.when}</span>}
          {note.skill && <span>{skillName(note.skill)}</span>}
        </div>
      )}
      {draft === undefined ? (
        <div
          className="mr-body"
          title={tr('Click to edit')}
          onClick={(e) => {
            if (!(e.target as Element).closest('a,button') && getSelection()?.isCollapsed)
              edit(note.body)
          }}
        >
          {content}
        </div>
      ) : (
        <textarea
          aria-label={tr('Memory text')}
          autoFocus
          maxLength={6000}
          value={draft}
          onChange={(e) => edit(e.target.value)}
          onBlur={() => void finish()}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') {
              e.stopPropagation()
              e.preventDefault()
              leave(e.currentTarget, () => edit(undefined))
            }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              const panel = e.currentTarget.closest('section')!
              void finish().then(() => panel.focus())
            }
          }}
        />
      )}
      {linked.length > 0 && (
        <div className="mr-links">
          {linked.map((t) => (
            <button key={t} onClick={() => open(t)}>
              <ArrowUpRight />
              <span className="d-truncate">{t}</span>
            </button>
          ))}
        </div>
      )}
      <Sources lines={note.seen} read={read} />
      {note.guess ? (
        <div className="mr-settle">
          <small>
            {note.times < note.enough!
              ? tr('Used once it shows up {note} more {note/time/times}', {
                  note: note.enough! - note.times
                })
              : tr('How it is used')}
          </small>
          <button onClick={() => settle(false)}>{tr("That's wrong")}</button>
          <button className="d-primary" onClick={() => settle(true)}>
            {tr("That's right")}
          </button>
        </div>
      ) : (
        <button className="mr-forget" onClick={archive}>
          <Trash2 />
          {tr('Forget')}
        </button>
      )}
    </>
  )
}

function Night({
  night,
  exists,
  open,
  read,
  undo
}: {
  night: MemoryNight
  exists: (title: string) => boolean
  open: (title: string) => void
  read: Read
  undo: () => void
}) {
  return (
    <article className="mr-night">
      <header>
        <time dateTime={night.date}>{dayName(night.date)}</time>
        {night.changes.length > 0 && (
          <button
            onClick={(e) => {
              // The button goes with the changes. The focus stays in the panel.
              e.currentTarget.closest('section')!.focus()
              undo()
            }}
          >
            {tr('Undo§what Aibo did')}
          </button>
        )}
      </header>
      <p>{night.digest}</p>
      {night.changes.map((change, i) => (
        <Change
          key={i}
          change={change}
          open={exists(change.title) ? () => open(change.title) : undefined}
          read={read}
        />
      ))}
    </article>
  )
}

/** Signs and no colours, which belong to the kinds of memories. */
const signs = {
  new: [Plus, tr('New§memory')],
  changed: [PencilLine, tr('Changed§memory')],
  gone: [Archive, tr('Put away')]
} as const

/** One change of a night: why, what it said before and what it says now. */
function Change({ change, open, read }: { change: MemoryChange; open?: () => void; read: Read }) {
  const [shown, unfold] = useState(false)
  const id = useId()
  const { op, title, before, after, guess } = change
  const [Sign, done] = signs[op === 'archive' ? 'gone' : before === undefined ? 'new' : 'changed']
  const lines = evidenceOf(change.because.split('\n'))
  const why = lines.filter((entry) => !entry.day)
  return (
    <div className="mr-change">
      <button aria-expanded={shown} aria-controls={id} onClick={() => unfold(!shown)}>
        <Sign role="img" aria-label={done} />
        <span className="d-truncate">{title}</span>
        {guess && <small>{tr('Guess')}</small>}
        <ChevronDown />
      </button>
      {shown && (
        <div id={id} className="mr-unfolded">
          {why.map((entry) => (
            <p key={entry.line}>{entry.words}</p>
          ))}
          <Sources lines={lines.filter((entry) => entry.day).map((entry) => entry.line)} read={read} />
          <dl>
            {before !== undefined && (
              <>
                <dt>{tr('Before§memory')}</dt>
                <dd>{memoryText(before)}</dd>
              </>
            )}
            <dt>{tr('Now§memory')}</dt>
            <dd>{after === undefined ? tr('Put away') : memoryText(after)}</dd>
          </dl>
          {open && (
            <button className="mr-open" onClick={open}>
              <ArrowUpRight />
              {tr('Open the memory')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** The journal, a day at a time. With an entry it stands at that one. */
function Days({ path, days, at }: { path: string; days: string[]; at?: Evidence }) {
  const [date, pick] = useState(at?.day ?? days[0])
  const all = at?.day && !days.includes(at.day) ? [...days, at.day].sort().reverse() : days
  const log = useResource<{ text: string }>(date ? path + '/day/' + date : undefined)
  const entries = (log.data?.text ?? '').split(/^(?=## \d\d:\d\d )/m).filter((e) => e.trim())
  const lit = at && date === at.day ? placeOf(entries, at) : -1
  const pills = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const row = pills.current
    const chosen = row?.querySelector<HTMLElement>('[aria-pressed=true]')
    // In the middle, so that the days around it are seen too.
    if (row && chosen)
      row.scrollLeft = chosen.offsetLeft - row.offsetLeft - (row.clientWidth - chosen.offsetWidth) / 2
  }, [])
  if (!all.length) return <p>{tr('No records yet')}</p>
  return (
    <>
      <div className="mr-days" ref={pills}>
        {all.map((d) => (
          <button key={d} aria-pressed={d === date} onClick={() => pick(d)}>
            {dayName(d)}
          </button>
        ))}
      </div>
      {log.error ? (
        <Status {...log} />
      ) : (
        <div className="mr-body">
          {entries.map((text, i) => (
            <Entry key={date + i} text={text} lit={i === lit} />
          ))}
        </div>
      )}
    </>
  )
}

/** Entries of the same minute are told apart by the words they hold. */
function placeOf(entries: string[], at: Evidence) {
  const flat = (text: string) => text.replace(/\s+/g, ' ')
  const quotes = [...at.words.matchAll(/“([^”]+)”/g)].map((m) => m[1])
  const score = (text: string) =>
    text.startsWith(`## ${at.time} `) ? 1 + quotes.filter((q) => flat(text).includes(q)).length : 0
  const scores = entries.map(score)
  const best = Math.max(0, ...scores)
  return best ? scores.indexOf(best) : -1
}

function Entry({ text, lit }: { text: string; lit: boolean }) {
  const { content, ready } = useReportMarkdown(text)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!lit || !ready) return
    const frame = requestAnimationFrame(() => {
      const entry = ref.current!
      const panel = entry.closest('.mr-panel')!
      panel.scrollTop += entry.getBoundingClientRect().top - panel.getBoundingClientRect().top - 56
      entry.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [lit, ready])
  return (
    <div ref={ref} className="mr-entry" data-lit={lit || undefined} tabIndex={lit ? -1 : undefined}>
      {content}
    </div>
  )
}
