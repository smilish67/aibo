import { useEffect, useRef, useState } from 'react'
import { ChevronUp, Square } from 'lucide-react'
import { underWay, type Making } from '@aibo/client'
import { tr } from '@aibo/words'
import { useHost } from './host'
import { Text, untitled } from './paper'
import { Results } from './stage'
import type { Talk } from './talk'

/** What is happening with it, in a few words. */
function how({ state, kind, doing, text }: Pick<Making, 'state' | 'kind' | 'doing' | 'text'>) {
  // A document that is being written says itself how far it is.
  const heading = kind === 'document' ? [...text.matchAll(/^#{1,4} (.+)$/gm)].at(-1)?.[1] : undefined
  return {
    waiting: tr('Comes next'),
    working: doing ?? heading ?? tr('Making it'),
    done: tr('It is there'),
    failed: tr("Couldn't be finished"),
    stopped: tr('Stopped.')
  }[state]
}

const Stop = ({ title, stop }: { title: string; stop: () => void }) => (
  <button className="stop" aria-label={tr('Stop “{title}”', { title })} onClick={stop}>
    <Square />
  </button>
)

/** One line for each thing that is under way. A touch reads along. */
export function Lines({ all, stop }: { all: readonly Making[]; stop: (id: string) => void }) {
  const { go, projectId } = useHost()
  const [open, unfold] = useState(false)
  const more = all.length - 2
  return (
    <div className="beside">
      {(open ? all : all.slice(0, 2)).map((making) => (
        <div className="line-of" role="status" key={making.id}>
          <button
            className="doing-now"
            onClick={() => go('project', { at: 'making', project: projectId!, id: making.id })}
          >
            <i className="breath" />
            <b>{making.title}</b>
            <span>{how(making)}</span>
          </button>
          <Stop title={making.title} stop={() => stop(making.id)} />
        </div>
      ))}
      {more > 0 && (
        <button
          className="doing-now"
          aria-expanded={open}
          aria-label={open ? tr('Show smaller') : tr('{count} more', { count: more })}
          onClick={() => unfold(!open)}
        >
          {open ? <ChevronUp /> : '+' + more}
        </button>
      )}
    </div>
  )
}

/** The sketch of a view is a list of its parts: a name, a colon, what is known of it. */
function Parts({ sketch }: { sketch: string }) {
  const lines = sketch
    .split('\n')
    .map((line) => line.replace(/^\s*(?:[-*]|#+)\s+/, '').trim())
    .filter(Boolean)
  return (
    <ul className="parts">
      {lines.map((line, i) => {
        const [, name = line, known] = /^(.+?)\s*(?::\s|：)\s*(.*)$/.exec(line) ?? []
        return (
          <li key={i}>
            <b>{name}</b>
            {known && <span>{known}</span>}
          </li>
        )
      })}
    </ul>
  )
}

/** What is being made, to read while it is. It turns into the real thing by itself. */
export function MakingPage({ talk, project, id }: { talk: Talk; project: string; id: string }) {
  const { projectId, route, back, swap } = useHost()
  const now = project === projectId ? talk.made.find((one) => one.id === id) : undefined
  const last = useRef(now)
  if (now) last.current = now
  const end = now && !underWay(now) ? now : talk.ended(id)
  const card = end?.state === 'done' ? end.card : undefined
  // Gone without a word of how: it ended while the line was down.
  const lost = !now && !end && talk.linked
  const front = route.pages.at(-1)?.at === 'making'
  useEffect(() => {
    if (!front) return
    if (card) swap({ at: end!.kind === 'view' ? 'view' : 'paper', project, id: card })
    else if (lost) back()
  }, [front, card, lost])
  const making = now ?? last.current
  const title = end?.title ?? making?.title
  if (card || !title) return null
  if (end)
    return (
      <article className="page paper">
        <h1>{title}</h1>
        <p role="status">{how({ ...end, text: '' })}</p>
        {end.state === 'done' && !!end.links?.length && <Results links={end.links} />}
        <button className="soft" onClick={back}>
          {tr('Close')}
        </button>
      </article>
    )
  const { kind, text, sketch } = making!
  // The words of a view are its source, which is nothing to read.
  const written = kind === 'view' ? '' : untitled(text, title)
  return (
    <article className="page paper">
      <h1>{title}</h1>
      <div className="line-of" role="status">
        <span className="sr">{title}</span>
        <i className="breath" />
        <span>{how(making!)}</span>
        <Stop title={title} stop={() => talk.stopOne(id)} />
      </div>
      {written ? (
        <Text source={written} />
      ) : (
        <div className="sketch">
          {kind === 'view' ? <Parts sketch={sketch} /> : <Text source={untitled(sketch, title)} />}
        </div>
      )}
    </article>
  )
}
