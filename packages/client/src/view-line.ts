import type { Issue } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { post, type WorkspaceClient } from './transport.ts'

// Screens Aibo builds run in closed frames without an origin or a network. One line leads out.
// It answers questions about the project, and everything that changes or opens something needs a
// press by the person inside that very screen.
export type ViewMessage = { id?: number; type: string; value?: any; pressed?: boolean }
export type ViewTarget = { url: string } | { issue: string } | { document: string }
type Options = {
  client: Pick<WorkspaceClient, 'request'>
  /** Addresses of the workspace, and of this one view. */
  root: string
  base: string
  projectId: string
  writable: boolean
  ask: (text: string) => void
  open: (target: ViewTarget) => void
  changed: (issue: Issue, undo: () => Promise<unknown>) => void
}
const reasons = {
  closed: tr('This only works when you press it yourself.'),
  unknown: tr('There is no such function.')
}
const send = (method: string, body: object) => ({ method, body: JSON.stringify(body) })

export async function answerView(o: Options, { type, value, pressed }: ViewMessage): Promise<unknown> {
  const { client, base } = o
  if (type === 'data')
    return (
      await client.request<{ value: unknown }>(base + '/data/' + encodeURIComponent(String(value)))
    ).value
  if (type === 'load') return (await client.request<{ value: unknown }>(base + '/state')).value
  if (type === 'save') {
    await client.request(base + '/state', send('PUT', { value: value ?? null }))
    return true
  }
  if (pressed !== true) throw Error(reasons.closed)
  if (type === 'ask') {
    const text = String(value).trim().slice(0, 2000)
    if (text) o.ask(text)
    return true
  }
  if (type === 'open') {
    const target = value as { url?: unknown; issue?: unknown; document?: unknown }
    if (typeof target?.url === 'string' && /^https?:/i.test(target.url) && URL.canParse(target.url))
      o.open({ url: target.url })
    else if (typeof target?.issue === 'string') o.open({ issue: target.issue })
    else if (typeof target?.document === 'string') o.open({ document: target.document })
    else throw Error(reasons.unknown)
    return true
  }
  if (type === 'change' && o.writable) {
    const { id, stateId, priority, due, title } = value as Record<string, any>
    const address = o.root + '/issues/' + encodeURIComponent(String(id))
    const before = await client.request<Issue>(address)
    if (before.projectId !== o.projectId) throw Error(reasons.unknown)
    const next = {
      ...(stateId !== undefined && { stateId }),
      ...(priority !== undefined && { priority }),
      ...(due !== undefined && { dueDate: due }),
      ...(title !== undefined && { title })
    }
    const old = Object.fromEntries(Object.keys(next).map((k) => [k, before[k as keyof Issue]]))
    await client.request(address, send('PATCH', next))
    o.changed(before, () => client.request(address, send('PATCH', old)))
    return true
  }
  throw Error(reasons.unknown)
}
/** Core knows which line belongs to the page it served, and which one the page made up. */
export async function acceptLine(o: Pick<Options, 'client' | 'base'>, key: string) {
  return (await o.client.request<{ ok: boolean }>(o.base + '/line', post({ key }))).ok
}
