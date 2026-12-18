import { Id } from '@aibo/protocol'

export type SharedLink =
  | { kind: 'issue' | 'thread'; id: string }
  | { kind: 'document'; id: string; projectId: string; mode: 'page' | 'edgeless' }
  | { kind: 'invalid' }

const targets = ['issue', 'thread', 'document'] as const
export type DocumentTarget = Extract<SharedLink, { kind: 'document' }>

export function readLink(query: URLSearchParams, workspace: string): SharedLink | undefined {
  const links = targets.filter((kind) => query.has(kind))
  if (!links.length) return
  const kind = links[0]
  const id = Id.safeParse(query.get(kind))
  if (
    links.length !== 1 ||
    query.getAll(kind).length !== 1 ||
    !id.success ||
    query.getAll('workspace').length > 1 ||
    (query.has('workspace') && query.get('workspace') !== workspace)
  )
    return { kind: 'invalid' }
  if (kind !== 'document') return { kind, id: id.data }
  const projectId = Id.safeParse(query.get('project'))
  if (!projectId.success || query.getAll('project').length !== 1) return { kind: 'invalid' }
  return {
    kind,
    id: id.data,
    projectId: projectId.data,
    mode: query.get('mode') === 'edgeless' ? 'edgeless' : 'page'
  }
}

export function consumeLink(workspace: string) {
  const url = new URL(location.href)
  const link = readLink(url.searchParams, workspace)
  if (link?.kind === 'invalid') replaceLink()
  return link
}

/** Keep only stable keys for refresh. Recheck permissions on every navigation. */
export function replaceLink(workspace?: string, link?: Exclude<SharedLink, { kind: 'invalid' }>) {
  const url = new URL(location.href)
  if (!link && !targets.some((k) => url.searchParams.has(k))) return
  // Keep OAuth redirects, host parameters and unrelated fragments intact.
  for (const key of [...targets, 'project', 'workspace', 'mode']) url.searchParams.delete(key)
  if (workspace && link) {
    url.searchParams.set('workspace', workspace)
    url.searchParams.set(link.kind, link.id)
    if (link.kind === 'document') {
      url.searchParams.set('project', link.projectId)
      url.searchParams.set('mode', link.mode)
    }
  }
  if (url.href !== location.href) history.replaceState(history.state, '', url)
}
