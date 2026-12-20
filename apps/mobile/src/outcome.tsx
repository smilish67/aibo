import { workspacePath } from '@aibo/client'
import { AssistantLink } from '@aibo/protocol'
import { ArrowUpRight } from 'lucide-react'
import { useData, useMobile } from './common'

export type Destination = AssistantLink

// Core revalidates access to the linked conversation, including empty rooms.
export function Outcome({ link }: { link: Destination }) {
  const { workspace, projects, open, preview, section } = useMobile()
  if (!AssistantLink.safeParse(link).success || !link.label.trim()) return null
  if (link.kind === 'section') {
    const dest = link.section
    if (dest === 'studio' || dest === 'arcadia') return null
    return (
      <button className="outcome" onClick={() => section(dest)}>
        {link.label}
        <ArrowUpRight />
      </button>
    )
  }
  if (link.kind === 'channel' || link.kind === 'issue' || link.kind === 'thread') {
    const url =
      workspacePath(workspace.id) +
      (link.kind === 'issue' ? '/issues/' : link.kind === 'channel' ? '/channels/' : '/messages/') +
      encodeURIComponent(link.id)
    return <WorkOutcome kind={link.kind} id={link.id} label={link.label} url={url} />
  }
  if (!('projectId' in link) || !projects.some((p) => p.id === link.projectId)) return null
  const project = link.projectId
  const id = 'id' in link ? link.id : undefined
  if (link.kind === 'document' || link.kind === 'report') {
    if (!id) return null
    return (
      <button
        className="outcome"
        onClick={() => preview(id, project, link.kind === 'report' ? link.heading : undefined)}
      >
        {link.label}
        <ArrowUpRight />
      </button>
    )
  }
  if (link.kind !== 'board' && link.kind !== 'project') return null
  return (
    <button className="outcome" onClick={() => open('board', id ?? '', project)}>
      {link.label}
      <ArrowUpRight />
    </button>
  )
}

function WorkOutcome({
  kind,
  id,
  label,
  url
}: {
  kind: 'issue' | 'thread' | 'channel'
  id: string
  label: string
  url: string
}) {
  const { open, room } = useMobile()
  const { data } = useData<{ id: string; projectId?: string; deletedAt?: string }>(
    url,
    kind === 'issue' ? ['issue:changed'] : ['channel:changed']
  )
  if (data?.id !== id || data.deletedAt) return null
  return (
    <button
      className="outcome"
      onClick={() =>
        kind === 'channel' ? room(id, data.projectId ?? undefined) : open(kind, id, data.projectId)
      }
    >
      {label}
      <ArrowUpRight />
    </button>
  )
}
