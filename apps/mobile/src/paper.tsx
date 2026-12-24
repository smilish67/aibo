import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, FileText, Globe, Pencil, Search, Share, SquareTerminal } from 'lucide-react'
import { Along, post, projectPath } from '@aibo/client'
import { useReportMarkdown } from '@aibo/work-ui'
import { tr } from '@aibo/words'
import type { Card } from './board'
import { Quiet, since, useHost, useRead } from './host'

type Source = { url: string; title: string }
type Look = { kind: string; label: string; url?: string; failed?: boolean }
type Branch = {
  id: string
  parent?: string
  title: string
  state: 'waiting' | 'looking' | 'found' | 'stopped' | 'failed'
  way: Look[]
  found?: string
  sources?: Source[]
  kept?: boolean
  why?: string
}
type Research = { state: string; branches: Branch[] }
type Read = Card & { document: boolean; text: string; sources: Source[]; map?: Research }

export const Text = ({ source }: { source: string }) => (
  <div className="md">{useReportMarkdown(source).content}</div>
)
/** The words often begin with the same title. */
export function untitled(text: string, title?: string) {
  const first = text.match(/^\s*#\s+(.+)\n/)
  return first && first[1]!.trim() === title ? text.slice(first[0].length) : text
}
const host = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : url)

function Sources({ of }: { of: Source[] }) {
  return (
    <ul className="sources" aria-label={tr('Sources')}>
      {of
        .filter((s) => /^https?:/i.test(s.url))
        .map((s) => (
          <li key={s.url}>
            <a href={s.url} target="_blank" rel="noopener noreferrer">
              <Globe />
              <span>{s.title || host(s.url)}</span>
              <small>{host(s.url)}</small>
            </a>
          </li>
        ))}
    </ul>
  )
}

const states: Partial<Record<Branch['state'], string>> = {
  waiting: tr('Waiting its turn'),
  looking: tr('Looking'),
  stopped: tr('Stopped'),
  failed: tr('Got no answer')
}
const looks: Record<string, typeof Search> = {
  search: Search,
  page: Globe,
  read: FileText,
  edit: Pencil,
  run: SquareTerminal
}
/** The way a question was looked into. On the canvas it unfolds to the right, here downwards. */
function Tree({
  map,
  project,
  id,
  title
}: {
  map: Research
  project: string
  id: string
  title: string
}) {
  const { client, workspace, say, go, push, run } = useHost()
  const [lifting, lift] = useState<string>()
  const writable = workspace.role !== 'guest'
  const takeOut = async (branch: string) => {
    lift(branch)
    await run(async () => {
      const path = projectPath(workspace.id, project) + '/documents/' + id + '/branches/' + branch
      const page = await client.request<{ id: string }>(path, post())
      push({ at: 'paper', project, id: page.id })
    })
    lift(undefined)
  }
  const ids = new Set(map.branches.map((b) => b.id))
  const under = (id?: string) =>
    map.branches.filter((b) => (id ? b.parent === id : !b.parent || !ids.has(b.parent)))
  const node = (b: Branch) => {
    const text = b.found ?? ''
    const [lead] = text.split(/\n+/)
    const rest = text.slice(lead!.length).trim()
    const live = b.state === 'looking'
    const word = b.kept === undefined ? states[b.state] : b.kept ? tr('Chosen') : tr('Dropped')
    const children = under(b.id)
    return (
      <li key={b.id} data-state={b.state} data-kept={b.kept === undefined ? undefined : String(b.kept)}>
        <b>{b.title}</b>
        {word && <small>{word}</small>}
        {b.why && <p className="why">{b.why}</p>}
        {live ? <Way way={b.way.slice(-3)} /> : lead && <Text source={lead} />}
        {!live && (!!rest || !!b.way.length || !!b.sources?.length) && (
          <details>
            <summary>
              {tr('Process and sources')} <ChevronDown />
            </summary>
            <Way way={b.way} />
            {rest && <Text source={rest} />}
            {!!b.sources?.length && <Sources of={b.sources} />}
            {b.state === 'found' && (
              <div className="actions">
                <button
                  className="soft"
                  onClick={() => {
                    say(
                      tr('In the research “{title}”, dig deeper into “{title2}”.', {
                        title,
                        title2: b.title
                      })
                    )
                    go('aibo')
                  }}
                >
                  {tr('Dig deeper')}
                </button>
                {writable && !!rest && (
                  <button className="soft" disabled={!!lifting} onClick={() => void takeOut(b.id)}>
                    {tr('Take out as a document')}
                  </button>
                )}
              </div>
            )}
          </details>
        )}
        {!!children.length && <ol>{children.map(node)}</ol>}
      </li>
    )
  }
  return (
    <ol className="tree" aria-label={tr('How it was found')}>
      {under().map(node)}
    </ol>
  )
}
const Way = ({ way }: { way: Look[] }) => (
  <ol className="way">
    {way.map((step, i) => {
      const Icon = looks[step.kind] ?? Search
      return (
        <li key={i} data-failed={step.failed}>
          <Icon />
          {step.url && /^https?:/i.test(step.url) ? (
            <a href={step.url} target="_blank" rel="noopener noreferrer">
              {step.label}
            </a>
          ) : (
            <span>{step.label}</span>
          )}
        </li>
      )
    })}
  </ol>
)

/** A file that lies on the canvas. The phone's own share sheet shows, keeps or passes it on. */
function Attached({ url, name, picture }: { url: string; name: string; picture: boolean }) {
  const [file, load] = useState<File | 'failed'>()
  const [words, read] = useState<string>()
  useEffect(() => {
    const life = new AbortController()
    fetch(url, { signal: life.signal })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const blob = await r.blob()
        if (blob.type.startsWith('text/') && blob.size < 400000) read(await blob.text())
        load(new File([blob], name, { type: blob.type }))
      })
      .catch(() => life.signal.aborted || load('failed'))
    return () => life.abort()
  }, [url, name])
  const shown = useMemo(
    () => (picture && file instanceof File ? URL.createObjectURL(file) : undefined),
    [picture, file]
  )
  useEffect(() => () => void (shown && URL.revokeObjectURL(shown)), [shown])
  if (file === 'failed') return <div className="empty">{tr("Couldn't open the file")}</div>
  if (!file) return <div className="waiting" role="status" aria-label={tr('Loading')} />
  const shareable = !!navigator.canShare?.({ files: [file] })
  return (
    <>
      {shown && <img className="picture" src={shown} alt={name} />}
      {words !== undefined && <pre className="source">{words}</pre>}
      {shareable && (
        <button className="soft" onClick={() => void navigator.share({ files: [file] }).catch(() => {})}>
          <Share /> {tr('Open, save')}
        </button>
      )}
    </>
  )
}

export function Paper({ project, id }: { project: string; id: string }) {
  const { client, workspace, about, swap } = useHost()
  const base = projectPath(workspace.id, project)
  const read = useRead<Read>(client, base + '/pages/' + encodeURIComponent(id), ['board:changed'])
  const page = read.data
  const title = page?.title
  // A view is a screen of its own, and its words are its source.
  const view = page?.kind === 'view'
  useEffect(() => {
    if (view) swap({ at: 'view', project, id })
  }, [view, swap, project, id])
  useEffect(() => {
    if (!title) return
    about({ label: tr('this document'), ids: [id] })
    return () => about(undefined)
  }, [about, id, title])
  if (!page || view) return <Quiet read={read} />
  const { map, sources, text } = page
  const body = untitled(text, title)
  const open = !body || map?.state === 'looking' || map?.state === 'weighing'
  return (
    <article className="page paper">
      <div className="titled">
        <h1>{title}</h1>
        <Along id={id} project={project} />
      </div>
      <small>{since(page.at)}</small>
      {page.file && (
        <Attached url={base + '/files/' + page.file} name={title!} picture={page.kind === 'picture'} />
      )}
      {map && open && <Tree map={map} project={project} id={id} title={title!} />}
      {body && !page.file && <Text source={body} />}
      {page.url && /^https?:/i.test(page.url) && (
        <a className="soft" href={page.url} target="_blank" rel="noopener noreferrer">
          <Globe /> {host(page.url)}
        </a>
      )}
      {!!sources.length && (
        <section>
          <h2>{tr('Sources')}</h2>
          <Sources of={sources} />
        </section>
      )}
      {map && !open && (
        <details className="group">
          <summary>
            <h2>{tr('How it was found')}</h2>
            <ChevronDown />
          </summary>
          <Tree map={map} project={project} id={id} title={title!} />
        </details>
      )}
    </article>
  )
}
