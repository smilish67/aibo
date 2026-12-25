import { useEffect } from 'react'
import {
  AppWindow,
  CircleDot,
  File,
  FileCode,
  FileText,
  Globe,
  Image,
  Link,
  MessageSquare,
  Sparkles,
  SquareTerminal,
  Workflow
} from 'lucide-react'
import { projectPath } from '@aibo/client'
import { tr } from '@aibo/words'
import { NewProject, Quiet, since, useHost, useRead } from './host'

export type Kind = keyof typeof icons
export type Card = {
  id: string
  kind: Kind
  title: string
  excerpt: string
  status?: string
  refId?: string
  url?: string
  version?: number
  file?: string
  at: string
  x: number
  y: number
  width: number
  height: number
}
const icons = {
  page: FileText,
  research: Workflow,
  view: AppWindow,
  session: SquareTerminal,
  web: Globe,
  source: FileCode,
  picture: Image,
  file: File,
  link: Link,
  issue: CircleDot,
  thread: MessageSquare
}
export const KindIcon = ({ kind }: { kind: Kind }) => {
  const Icon = icons[kind] ?? FileText
  return <Icon aria-hidden="true" />
}

/** Where something that lies on the canvas opens on a phone. */
export function useOpen() {
  const { push, go } = useHost()
  return (project: string, c: Card) => {
    if (c.kind === 'view') push({ at: 'view', project, id: c.id })
    else if (c.kind === 'issue' && c.refId) go('issues', { at: 'issue', id: c.refId })
    else if (c.kind === 'thread' && c.refId) push({ at: 'channels', thread: c.refId })
    else if (c.kind === 'session' && c.refId)
      push({ at: 'session', id: c.refId, title: c.title, project })
    else if ((c.kind === 'web' || c.kind === 'link') && c.url)
      window.open(c.url, '_blank', 'noopener,noreferrer')
    else push({ at: 'paper', project, id: c.id })
  }
}

export function Board() {
  const { client, workspace, projectId, about, write, pc } = useHost()
  const path = projectId ? projectPath(workspace.id, projectId) : undefined
  const cards = useRead<Card[]>(client, path && path + '/pages', ['board:changed', 'aibo:insert_card'])
  const open = useOpen()
  useEffect(() => {
    about({ label: tr('the canvas') })
    return () => about(undefined)
  }, [about])
  if (!path)
    return (
      <div className="page">
        <div className="empty">
          {workspace.role === 'guest' ? tr('No projects yet') : tr('Create your first project')}
        </div>
        {workspace.role !== 'guest' && (
          <section className="rows">
            <NewProject />
          </section>
        )}
      </div>
    )
  return (
    <div className="page board">
      <div className="readonly">
        <small>{tr('Read only')}</small>
        <button onClick={() => write()}>
          <Sparkles />
          {tr('Ask Aibo to change it')}
        </button>
      </div>
      <Quiet
        read={cards}
        empty={
          cards.data &&
          !cards.data.length &&
          (pc ? tr('What you ask Aibo for ends up here') : tr('Nothing here yet'))
        }
      >
        <div className="papers">
          {cards.data?.map((c) => (
            <button key={c.id} className="paper-row" onClick={() => open(projectId!, c)}>
              {c.kind === 'picture' && c.file ? (
                <img src={path + '/files/' + c.file} alt="" loading="lazy" />
              ) : (
                <span className="mark-of" data-kind={c.kind}>
                  <KindIcon kind={c.kind} />
                </span>
              )}
              <span>
                <b>{c.title}</b>
                {(c.excerpt || c.status) && <p>{c.excerpt || c.status}</p>}
                <small>{since(c.at)}</small>
              </span>
            </button>
          ))}
        </div>
      </Quiet>
    </div>
  )
}
