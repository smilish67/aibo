import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, FileText, Globe, Pencil, Search, Share, SquareTerminal } from 'lucide-react'
import { projectPath } from '@aibo/client'
import { useReportMarkdown } from '@aibo/work-ui'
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
const host = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : url)

function Sources({ of }: { of: Source[] }) {
  return (
    <ul className="sources" aria-label="근거">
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
  waiting: '차례를 기다려요',
  looking: '보고 있어요',
  stopped: '멈췄어요',
  failed: '답을 얻지 못했어요'
}
const looks: Record<string, typeof Search> = {
  search: Search,
  page: Globe,
  read: FileText,
  edit: Pencil,
  run: SquareTerminal
}
/** The way a question was looked into. On the canvas it unfolds to the right, here downwards. */
function Tree({ map, title }: { map: Research; title: string }) {
  const { say, go } = useHost()
  const ids = new Set(map.branches.map((b) => b.id))
  const under = (id?: string) =>
    map.branches.filter((b) => (id ? b.parent === id : !b.parent || !ids.has(b.parent)))
  const node = (b: Branch) => {
    const text = b.found ?? ''
    const [lead] = text.split(/\n+/)
    const rest = text.slice(lead!.length).trim()
    const live = b.state === 'looking'
    const word = b.kept === undefined ? states[b.state] : b.kept ? '골랐어요' : '뺐어요'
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
              과정과 근거 <ChevronDown />
            </summary>
            <Way way={b.way} />
            {rest && <Text source={rest} />}
            {!!b.sources?.length && <Sources of={b.sources} />}
            {b.state === 'found' && (
              <button
                className="soft"
                onClick={() => {
                  say(`“${title}” 조사에서 “${b.title}” 쪽을 더 파고들어 줘.`)
                  go('aibo')
                }}
              >
                더 파고들기
              </button>
            )}
          </details>
        )}
        {!!children.length && <ol>{children.map(node)}</ol>}
      </li>
    )
  }
  return (
    <ol className="tree" aria-label="조사 과정">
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
  if (file === 'failed') return <div className="empty">파일을 열지 못했어요</div>
  if (!file) return <div className="waiting" role="status" aria-label="불러오는 중" />
  const shareable = !!navigator.canShare?.({ files: [file] })
  return (
    <>
      {shown && <img className="picture" src={shown} alt={name} />}
      {words !== undefined && <pre className="source">{words}</pre>}
      {shareable && (
        <button className="soft" onClick={() => void navigator.share({ files: [file] }).catch(() => {})}>
          <Share /> 열기, 저장
        </button>
      )}
    </>
  )
}

export function Paper({ project, id }: { project: string; id: string }) {
  const { client, workspace, about } = useHost()
  const base = projectPath(workspace.id, project)
  const read = useRead<Read>(client, base + '/pages/' + encodeURIComponent(id), ['board:changed'])
  const page = read.data
  const title = page?.title
  useEffect(() => {
    if (!title) return
    about({ label: '이 문서', ids: [id] })
    return () => about(undefined)
  }, [about, id, title])
  if (!page) return <Quiet read={read} />
  const { map, sources, text } = page
  // The words often begin with the same title.
  const first = text.match(/^\s*#\s+(.+)\n/)
  const body = first && first[1]!.trim() === title ? text.slice(first[0].length) : text
  const open = !body || map?.state === 'looking' || map?.state === 'weighing'
  return (
    <article className="page paper">
      <h1>{title}</h1>
      <small>{since(page.at)}</small>
      {page.file && (
        <Attached url={base + '/files/' + page.file} name={title!} picture={page.kind === 'picture'} />
      )}
      {map && open && <Tree map={map} title={title!} />}
      {body && !page.file && <Text source={body} />}
      {page.url && /^https?:/i.test(page.url) && (
        <a className="soft" href={page.url} target="_blank" rel="noopener noreferrer">
          <Globe /> {host(page.url)}
        </a>
      )}
      {!!sources.length && (
        <section>
          <h2>근거</h2>
          <Sources of={sources} />
        </section>
      )}
      {map && !open && (
        <details className="group">
          <summary>
            <h2>조사 과정</h2>
            <ChevronDown />
          </summary>
          <Tree map={map} title={title!} />
        </details>
      )}
    </article>
  )
}
