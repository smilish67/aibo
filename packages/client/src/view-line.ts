import type { Issue, ServerEvent } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { post, RequestError, type WorkspaceClient } from './transport.ts'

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

export async function answerView(
  o: Options,
  { type, value, pressed }: ViewMessage,
  line?: ViewLine
): Promise<unknown> {
  const { client, base } = o
  if (type === 'data')
    return (
      await client.request<{ value: unknown }>(base + '/data/' + encodeURIComponent(String(value)))
    ).value
  if (type === 'load') {
    const saved = await client.request<{ value: unknown; version: string }>(base + '/state')
    if (line) line.version = saved.version
    return saved.value
  }
  if (type === 'save') {
    await save(o, value ?? null, line)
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
    const fields = Object.keys(next) as (keyof Issue)[]
    const old = Object.fromEntries(fields.map((k) => [k, before[k]]))
    const after = await client.request<Issue>(address, send('PATCH', next))
    o.changed(before, async () => {
      // What somebody has changed since is theirs.
      const now = await client.request<Issue>(address)
      if (fields.some((k) => now[k] !== after[k])) throw new RequestError(409, 'undo_incomplete')
      await client.request(address, send('PATCH', old))
    })
    return true
  }
  throw Error(reasons.unknown)
}
// A page that keeps() joins what others saved with its own, so it may only write over what it has
// seen. A save that is still on its way counts as seen: the last one of a page that is being closed
// follows it without having heard of it.
async function save({ client, base }: Options, value: unknown, line?: ViewLine) {
  const held = line?.keeps ? line.version : undefined
  const before = line?.keeps ? line.saving : undefined
  const next = (async () => {
    const version = (await before?.catch(() => undefined)) ?? held
    const saved = await client.request<{ version: string }>(
      base + '/state',
      send('PUT', { value, version })
    )
    if (line) line.version = saved.version
    return saved.version
  })()
  if (line) line.saving = next
  try {
    await next
  } finally {
    if (line?.saving === next) line.saving = undefined
  }
}
/** A page says for itself when nothing is kept of what is entered in it. The rest of what goes wrong
 * with a page is a fault of the page. */
export const isAboutKeeping = ({ type, value }: ViewMessage) =>
  type === 'problem' && /view_too_large|another shape than keep\(\)/.test(String(value))
/** The line to one page that is open here. */
export type ViewLine = {
  port: MessagePort
  view: string
  /** It keeps what the person enters with keep(), and takes in what was changed elsewhere. */
  keeps?: true
  /** The mark of what it last read or wrote of what is kept, and the save that is on its way. */
  version?: string
  saving?: Promise<string>
  /** When it last saved something. */
  saved?: number
}
/** Notes what a page says about itself. */
export function noted(line: ViewLine, { type }: ViewMessage) {
  if (type === 'keeps') line.keeps = true
  if (type === 'save') line.saved = Date.now()
}
/** Whether a page should look again. One that doesn't look after what it saved would take its own saving
 * for news, and draw over what the person is doing. */
export const isNews = (line: ViewLine, e: ServerEvent) =>
  ['ws:ready', 'issue:changed', 'board:changed', 'project:changed'].includes(e.type) &&
  !(
    e.type === 'board:changed' &&
    e.blockId === line.view &&
    !line.keeps &&
    Date.now() - (line.saved ?? 0) < 3000
  )
/** Core knows which line belongs to the page it served, and which one the page made up. */
export async function acceptLine(o: Pick<Options, 'client' | 'base'>, key: string) {
  return (await o.client.request<{ ok: boolean }>(o.base + '/line', post({ key }))).ok
}
