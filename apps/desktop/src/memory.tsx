import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, CalendarDays, FolderOpen, Moon, Search, Trash2, X } from 'lucide-react'
import { post } from '@aibo/client'
import { useReportMarkdown } from '@aibo/work-ui'
import { locale, tr } from '@aibo/words'
import { memoryGraph, type Dot, type Line } from './memory-graph'
import { Status, failure, hue, updated, useHost, useResource } from './shared'
import './memory.css'

type Kind = 'decision' | 'preference' | 'fact' | 'lesson'
type Memory = {
  id: string
  title: string
  kind: Kind
  project?: string
  updated: string
  uses: number
  confirmed: boolean
  /** Nobody said this. Aibo concluded it from what it has seen. */
  guess: boolean
  seen: string[]
  times?: number
  enough?: number
  body: string
  links: string[]
}
type Change = {
  op: 'save' | 'archive'
  title: string
  because: string
  before?: string
  after?: string
  /** Set for guesses. */
  seen?: string[]
}
type Dream = {
  date: string
  digest: string
  changes: Change[]
  question?: { text: string; note: { title: string; body: string }; status: string }
}
type Vault = { memories: Memory[]; dreams: Dream[]; days: string[]; dreaming: boolean }

const kinds: Record<Kind, [string, string]> = {
  decision: [tr('Decisions'), '#8fb2f2'],
  preference: [tr('Tastes'), '#e79dc2'],
  lesson: [tr('Lessons'), '#e3b96a'],
  fact: [tr('Facts'), '#76c9ab']
}
const day = (value: string) =>
  new Date(value).toLocaleDateString(locale(), { month: 'long', day: 'numeric' })
/** A guess is hollow until somebody says that it is right. */
const Mark = ({ of: { kind, guess } }: { of: Pick<Memory, 'kind' | 'guess'> }) => (
  <i
    style={guess ? { boxShadow: 'inset 0 0 0 1.5px ' + kinds[kind][1] } : { background: kinds[kind][1] }}
  />
)

export function MemoryRoom() {
  const { root, client, run, notify, workspace } = useHost()
  const path = root + '/arcadia/vault'
  const vault = useResource<Vault>(path, ['arcadia:question', 'aibo:reply'])
  const [query, search] = useState('')
  const [only, choose] = useState<Kind>()
  const [title, open] = useState<string>()
  const [panel, show] = useState<'night' | 'days'>()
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
  const night = vault.data?.dreams.find((d) => d.changes.length || d.question?.status === 'pending')
  const question = vault.data?.dreams.find((d) => d.question?.status === 'pending')

  function archive(target: Memory) {
    open(undefined)
    run(async () => {
      const { name } = await client.request<{ name: string }>(
        path + '/archive',
        post({ title: target.title })
      )
      vault.reload()
      notify(tr('Forgot “{title}”.', { title: target.title }), () =>
        run(async () => {
          await client.request(path + '/restore', post({ name }))
          vault.reload()
        })
      )
    })
  }
  function sleep() {
    run(async () => {
      await client.request(path + '/dream', post())
      vault.reload()
    })
  }
  function settle(target: Memory, right: boolean) {
    run(async () => {
      const { name } = await client.request<{ name?: string }>(
        path + '/guess',
        post({ title: target.title, right })
      )
      vault.reload()
      if (right) return
      open(undefined)
      notify(tr("“{title}” won't be guessed again.", { title: target.title }), () =>
        run(async () => {
          await client.request(path + '/restore', post({ name }))
          vault.reload()
        })
      )
    })
  }
  function decide(date: string, decision: 'accept' | 'dismiss') {
    run(async () => {
      await client.request(path + '/question', post({ date, decision }))
      vault.reload()
    })
  }
  if (!vault.data) return <Status {...vault} />
  const { dreaming } = vault.data
  return (
    <div className="mr" data-open={note || panel ? '' : undefined}>
      <Map
        memories={memories!}
        shown={shown}
        filtered={!!query || !!only}
        chosen={title}
        covered={!!note || !!panel}
        asked={!!question?.question && !panel && !note}
        open={open}
      />
      <aside className="mr-list" aria-label={tr('Memories')}>
        <label className="mr-search">
          <Search />
          <input
            type="search"
            aria-label={tr('Search memory')}
            placeholder={tr('Search memory')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
        <div className="mr-kinds">
          {(Object.keys(kinds) as Kind[]).map((k) => (
            <button key={k} aria-pressed={only === k} onClick={() => choose(only === k ? undefined : k)}>
              <i style={{ background: kinds[k][1] }} />
              {kinds[k][0]}
            </button>
          ))}
        </div>
        <div className="mr-rows">
          {shown.map((m) => (
            <button
              key={m.id}
              aria-current={m.title === title}
              onClick={() => {
                show(undefined)
                open(m.title)
              }}
            >
              <Mark of={m} />
              <span className="d-truncate">{m.title}</span>
              {m.guess && <small>{tr('Guess')}</small>}
            </button>
          ))}
          {!shown.length && (
            <p>{memories!.length ? tr('Nothing') : tr('It fills up as you work together')}</p>
          )}
        </div>
      </aside>
      <div className="mr-tools">
        <button
          aria-pressed={panel === 'night'}
          onClick={() => show(panel === 'night' ? undefined : 'night')}
          title={tr('Sorted overnight')}
        >
          <Moon />
          {dreaming
            ? tr('Sorting')
            : night?.changes.length
              ? tr('Overnight {count}', { count: night.changes.length })
              : tr('Overnight')}
        </button>
        <button
          aria-label={tr('Past records')}
          title={tr('Past records')}
          aria-pressed={panel === 'days'}
          onClick={() => show(panel === 'days' ? undefined : 'days')}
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
      {question?.question && !panel && !note && (
        <div className="mr-question" role="group" aria-label={tr('Morning question')}>
          <b>{question.question.text}</b>
          <p>{question.question.note.body}</p>
          <div>
            {memories!.some((m) => m.guess && m.title === question.question!.note.title) && (
              <button className="mr-why" onClick={() => open(question.question!.note.title)}>
                {tr('Why?')}
              </button>
            )}
            <button onClick={() => decide(question.date, 'dismiss')}>{tr('No')}</button>
            <button className="d-primary" onClick={() => decide(question.date, 'accept')}>
              {tr('Yes, always')}
            </button>
          </div>
        </div>
      )}
      {panel ? (
        <section
          className="mr-panel"
          aria-label={panel === 'night' ? tr('Sorted overnight') : tr('Past records')}
        >
          <button className="mr-close" aria-label={tr('Close')} onClick={() => show(undefined)}>
            <X />
          </button>
          {panel === 'night' ? (
            <>
              {vault.data.dreams.map((d) => (
                <Night
                  key={d.date}
                  dream={d}
                  open={(t) => {
                    show(undefined)
                    open(t)
                  }}
                  undo={() =>
                    run(async () => {
                      await client.request(path + '/undo', post({ date: d.date }))
                      vault.reload()
                    }, tr('Undone.'))
                  }
                />
              ))}
              <button className="mr-now" disabled={dreaming} onClick={sleep}>
                <Moon />
                {dreaming ? tr('Sorting') : tr('Sort now')}
              </button>
            </>
          ) : (
            <Days path={path} days={vault.data.days} />
          )}
        </section>
      ) : (
        note && (
          <Note
            key={note.id}
            note={note}
            all={memories!}
            open={open}
            archive={() => archive(note)}
            settle={(right) => settle(note, right)}
            close={() => open(undefined)}
            save={async (body) => {
              try {
                await client.request(path + '/note', updated('PUT', { title: note.title, body }))
                vault.reload()
                return true
              } catch (e) {
                notify(failure(e))
                return false
              }
            }}
          />
        )
      )}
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
        colour: kinds[m.kind][1],
        hollow: m.guess,
        size: 5 + Math.min(6, Math.sqrt(m.uses + 2 * back(m.title)))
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
  useEffect(() => {
    const box = canvas.current!.getBoundingClientRect()
    const panel = covered ? Math.min(400, box.width * 0.46) + 14 : 0
    graph.current?.room(246, panel, asked ? 150 : 0)
  }, [covered, asked])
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
  archive,
  settle,
  close,
  save
}: {
  note: Memory
  all: Memory[]
  open: (title: string) => void
  archive: () => void
  settle: (right: boolean) => void
  close: () => void
  save: (body: string) => Promise<boolean>
}) {
  const [draft, edit] = useState<string>()
  const source = note.body.replace(/\[\[([^\]|#]+)(?:[|#]([^\]]*))?\]\]/g, (_, t, label) => label || t)
  const { content } = useReportMarkdown(source)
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
  return (
    <section className="mr-panel" aria-label={note.title}>
      <button className="mr-close" aria-label={tr('Close')} onClick={close}>
        <X />
      </button>
      <h2>{note.title}</h2>
      <small>
        <Mark of={note} />
        {[kinds[note.kind][0], note.guess && tr('Guess'), note.project, day(note.updated)]
          .filter(Boolean)
          .join(' · ')}
      </small>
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
              edit(undefined)
            }
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void finish()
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
      {note.seen.length > 0 && (
        <ol className="mr-seen" aria-label={tr('What it saw')}>
          {note.seen.toReversed().map((entry) => {
            const [date, time, ...rest] = entry.split(' ')
            const text = rest.join(' ').replace(/“#+ /g, '“')
            return (
              <li key={entry}>
                <time title={time}>{day(date)}</time>
                <span title={text}>{text}</span>
              </li>
            )
          })}
        </ol>
      )}
      {note.guess ? (
        <div className="mr-settle">
          <small>
            {note.times! < note.enough!
              ? tr('Used once it shows up {note} more {note/time/times}', {
                  note: note.enough! - note.times!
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
    </section>
  )
}

function Night({
  dream,
  open,
  undo
}: {
  dream: Dream
  open: (title: string) => void
  undo: () => void
}) {
  return (
    <article className="mr-night">
      <header>
        <time>{day(dream.date)}</time>
        {dream.changes.length > 0 && <button onClick={undo}>{tr('Undo§what Aibo did')}</button>}
      </header>
      <p>{dream.digest}</p>
      {dream.changes.map((c, i) => (
        <button key={i} title={c.because} disabled={c.op === 'archive'} onClick={() => open(c.title)}>
          <i
            data-op={c.op === 'archive' ? 'gone' : c.before === undefined ? 'new' : 'changed'}
            data-guess={c.seen && ''}
          />
          <span className="d-truncate">{c.title}</span>
          {c.seen && <small>{tr('Guess')}</small>}
        </button>
      ))}
    </article>
  )
}

function Days({ path, days }: { path: string; days: string[] }) {
  const [date, pick] = useState(days[0])
  const log = useResource<{ text: string }>(date ? path + '/day/' + date : undefined)
  const { content } = useReportMarkdown(log.data?.text ?? '')
  if (!days.length) return <p>{tr('No records yet')}</p>
  return (
    <>
      <div className="mr-days">
        {days.map((d) => (
          <button key={d} aria-pressed={d === date} onClick={() => pick(d)}>
            {day(d)}
          </button>
        ))}
      </div>
      <div className="mr-body">{content}</div>
    </>
  )
}
