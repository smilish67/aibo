import { AssistantLink, Id, InstructionResult } from '@aibo/protocol'
import { tr } from '@aibo/words'

export type Delegation = { kind: 'issue' | 'thread'; id: string }
export type InstructionProgress =
  | {
      type: 'read-access'
      id: string
      category: 'channel' | 'file' | 'calendar'
      provider: string
      subject: string
    }
  | {
      type: 'speak'
      speechId: string
      text: string
      original?: string
      /** To be read and not said aloud, because its moment is over or the voice speaks another language. */
      quiet?: true
    }
  | {
      type: 'ask'
      id: string
      kind: 'permission' | 'question'
      title: string
      detail?: string
      /** The detail is a command, not words. */
      code?: true
      /** The detail is what others would read. */
      quote?: true
      /** The person does something themself on what Aibo has in hand, and says when they are done. */
      self?: true
      options: { id: string; label: string }[]
    }
  /** Somebody answered it, here or on another device. */
  | { type: 'answered'; id: string }
  | { type: 'work'; step: WorkStep }
  /** `made` came out of Aibo's work. Without it the person asked to see it, or with `awaited` asked to
   * see it as soon as it is there. */
  | { type: 'show'; link: AssistantLink; made?: true; awaited?: true }
  | { type: 'release' }
  | {
      type: 'tab'
      tabId: string
      title?: string
      startShell?: true
      session?: true
      made?: true
      awaited?: true
    }
  /** A tab that came or moved on in the background. The person stays where they are. */
  | { type: 'tab'; tabId: string; quiet: true; url: string; title: string }
  /** One Aibo only read, and nobody looked at. */
  | { type: 'tab'; tabId: string; quiet: true; closed: true }
  /** Aibo has a page or another program in hand. `/companion/sight` shows how it looks. */
  | { type: 'hand'; on: true; title: string; tabId?: string }
  | { type: 'hand'; on: false }
  /** Something was changed, and goes back through `/assistant/undo/:id`. */
  | { type: 'undo'; id: string; text: string }
/** The tag for the detail of a question: a command, words that others would read, or an explanation. */
export const askDetail = ({ code, quote }: { code?: true; quote?: true }) =>
  code ? 'code' : quote ? 'blockquote' : 'p'
/** What someone is asked, as a whole sentence. */
export const askTitle = ({ kind, title }: { kind: 'permission' | 'question'; title: string }) =>
  kind === 'question' || title.endsWith('?') ? title : tr('{title}?', { title })
export type WorkStep = {
  id: string
  kind: 'search' | 'page' | 'read' | 'edit' | 'run' | 'app' | 'hand'
  label: string
  done: boolean
  failed?: true
}
const kinds = ['search', 'page', 'read', 'edit', 'run', 'app', 'hand']
type Observer = {
  update: (frame: InstructionProgress) => void
  delegation?: Delegation
  askedForAccess?: boolean
}
const observers = new Map<string, Observer>()
export function watchInstruction(id: string, update: Observer['update'], delegation?: Delegation) {
  const observer = { update, delegation }
  observers.set(id, observer)
  return () => {
    if (observers.get(id) === observer) observers.delete(id)
  }
}
export function observedRequest(id: string, body: object) {
  const listener = observers.get(id)
  return {
    method: 'POST',
    headers: listener ? { accept: 'application/x-ndjson', 'x-aibo-turn': id } : undefined,
    body: JSON.stringify({
      ...body,
      ...(listener?.delegation ? { delegation: listener.delegation } : {})
    })
  }
}
export function requiresOnline(id: string) {
  const observer = observers.get(id)
  return !!(observer?.delegation || observer?.askedForAccess)
}
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i
function label(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    !!value.trim() &&
    value.length <= 512 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  )
}
export function frame(value: unknown): InstructionProgress {
  if (value && typeof value === 'object' && 'type' in value) {
    if (value.type === 'read-access') {
      const { id, category, provider, subject } = value as Record<string, unknown>
      if (
        typeof id === 'string' &&
        uuid.test(id) &&
        (category === 'channel' || category === 'file' || category === 'calendar') &&
        label(provider) &&
        label(subject)
      )
        return { type: value.type, id, category, provider, subject }
    }
    if (value.type === 'release') return { type: value.type }
    if (value.type === 'answered' && 'id' in value && uuid.test(String(value.id)))
      return { type: value.type, id: String(value.id) }
    if (value.type === 'undo' && 'id' in value && uuid.test(String(value.id)) && 'text' in value)
      return { type: value.type, id: String(value.id), text: String(value.text).slice(0, 200) }
    if (value.type === 'show' && 'link' in value)
      return {
        type: value.type,
        link: AssistantLink.parse(value.link),
        ...('made' in value && value.made === true ? { made: true as const } : {}),
        ...('awaited' in value && value.awaited === true ? { awaited: true as const } : {})
      }
    if (value.type === 'hand' && 'on' in value) {
      const { on, title, tabId } = value as Record<string, unknown>
      if (on === false) return { type: value.type, on }
      if (on === true && typeof title === 'string')
        return {
          type: value.type,
          on,
          title: title.slice(0, 200),
          ...(tabId === undefined ? {} : { tabId: Id.parse(tabId) })
        }
    }
    if (value.type === 'tab' && 'quiet' in value) {
      const { tabId, url, title, closed } = value as Record<string, unknown>
      if (closed === true) return { type: value.type, tabId: Id.parse(tabId), quiet: true, closed }
      if (typeof url === 'string' && /^https?:\/\//.test(url) && typeof title === 'string')
        return {
          type: value.type,
          tabId: Id.parse(tabId),
          quiet: true,
          url: url.slice(0, 4096),
          title: title.slice(0, 200)
        }
    } else if (value.type === 'tab' && 'tabId' in value)
      return {
        type: value.type,
        tabId: Id.parse(value.tabId),
        ...('title' in value && typeof value.title === 'string'
          ? { title: value.title.slice(0, 200) }
          : {}),
        ...('startShell' in value && value.startShell === true ? { startShell: true as const } : {}),
        ...('session' in value && value.session === true ? { session: true as const } : {}),
        ...('made' in value && value.made === true ? { made: true as const } : {}),
        ...('awaited' in value && value.awaited === true ? { awaited: true as const } : {})
      }
    if (
      value.type === 'speak' &&
      'text' in value &&
      'speechId' in value &&
      typeof value.text === 'string' &&
      value.text.length <= 350
    )
      return {
        type: value.type,
        text: value.text,
        speechId: Id.parse(value.speechId),
        ...('original' in value && typeof value.original === 'string' && value.original.length <= 350
          ? { original: value.original }
          : {}),
        ...('quiet' in value && value.quiet === true ? { quiet: true as const } : {})
      }
    if (value.type === 'ask') {
      const { id, kind, title, detail, code, quote, self, options } = value as Record<string, unknown>
      if (
        typeof id === 'string' &&
        uuid.test(id) &&
        (kind === 'permission' || kind === 'question') &&
        typeof title === 'string' &&
        (detail === undefined || typeof detail === 'string') &&
        Array.isArray(options) &&
        options.length > 0 &&
        options.length <= 6 &&
        options.every((o) => typeof o?.id === 'string' && typeof o?.label === 'string')
      )
        return {
          type: value.type,
          id,
          kind,
          title,
          ...(detail === undefined ? {} : { detail }),
          ...(code === true ? { code } : {}),
          ...(quote === true ? { quote } : {}),
          ...(self === true ? { self } : {}),
          options: options.map((o) => ({ id: o.id, label: o.label }))
        }
    }
    if (value.type === 'work' && 'step' in value) {
      const step = value.step as Partial<WorkStep> | null
      if (
        step &&
        typeof step.id === 'string' &&
        typeof step.label === 'string' &&
        kinds.includes(step.kind as string)
      )
        return {
          type: value.type,
          step: {
            id: step.id,
            kind: step.kind as WorkStep['kind'],
            label: step.label.slice(0, 200),
            done: step.done === true,
            ...(step.failed ? { failed: true as const } : {})
          }
        }
    }
  }
  throw Error('invalid_progress')
}
export async function streamInstruction(
  res: Response,
  id: string,
  error: (status: number, code: string) => Error
) {
  if (!res.body) throw error(502, 'missing_response')
  const lines = res.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = '',
    total = 0
  let result: InstructionResult | undefined
  try {
    for (;;) {
      const { value, done } = await lines.read()
      if (done) break
      total += value.length
      if (total > 8 * 1024 * 1024) throw error(502, 'large_response')
      buffer += value
      for (let end = buffer.indexOf('\n'); end !== -1; end = buffer.indexOf('\n')) {
        if (result) throw error(502, 'trailing_frame')
        const item = JSON.parse(buffer.slice(0, end))
        buffer = buffer.slice(end + 1)
        if (item.type === 'error')
          throw error(Number(item.status) || 500, String(item.code || 'request_failed'))
        if (item.type === 'result') {
          result = InstructionResult.parse(item.result)
          if (result.id !== id) throw error(409, 'wrong_turn')
          continue
        }
        const event = frame(item)
        // Once a turn asks for consent, a disconnect must never enqueue a replay.
        const observer = observers.get(id)
        if (observer && (event.type === 'read-access' || event.type === 'ask'))
          observer.askedForAccess = true
        // A UI exception must never turn a delivered action into a second request.
        try {
          observer?.update(event)
        } catch {}
      }
    }
    if (!result || buffer.trim()) throw error(502, 'missing_result')
    return result
  } finally {
    await lines.cancel().catch(() => {})
  }
}
