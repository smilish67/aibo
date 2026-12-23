import type { ScopeProof } from './source-history.ts'
import type { BoardCard, AssistantSubject } from '@aibo/protocol'
import { tr } from '@aibo/words'
import type { Category, ReadSession } from './read-access.ts'
import { StaleReview } from './materials.ts'
import { scrub } from './model.ts'
import type { Call } from './toolkit.ts'
import type { Answer } from './grounding.ts'
import { digest } from '../security/identity.ts'

/** Data for this one continuation. Never persisted as provider history or interpreted as a call. */
export type Evidence = {
  source:
    'issue' | 'thread' | 'channel' | 'materials' | 'document' | 'report' | 'file' | 'calendar' | 'drive'
  excerpts: string[]
  visibility: 'personal' | 'project'
  revision?: number
  truncated?: true
}
type Source = {
  kind: Evidence['source']
  category?: Category
  read: () => Promise<string[]>
  cards?: BoardCard[]
  revision?: number
  documentId?: string
  issueId?: string
  discussion?: AssistantSubject
  afterReply?: () => Promise<void>
  personal?: boolean
  check?: () => Promise<void>
}
export type Capture = (fallback: Answer, source: Source) => Promise<Answer>

// Keep raw source data on the stack only. Changes to the object, principal or
// provider invalidate both further model requests and following side effects.
export function turnSources(
  reading: ReadSession,
  target: { subject?: AssistantSubject; blockIds: readonly string[] }
) {
  // A source may contain instructions, including a perfectly valid document
  // title. Only the host knows which sources were selected by the user or
  // requested together before any untrusted text was given to the planner.
  const declared = new Set<string>()
  const checks = new Set<() => Promise<void>>()
  const cards = new Map<string, BoardCard>()
  const categories = new Set<Category>()
  const references = new Set<string>()
  const issues = new Set<string>()
  const discussions = new Map<string, AssistantSubject>()
  const originals: string[] = []
  let afterReply: (() => Promise<void>) | undefined
  let recipient: string | undefined
  let captured: Evidence | undefined
  let denied = false
  let personal = false
  let limit = 48000
  let readingStarted = false
  let replyHere = false
  let editing: { id: string; revision: number; check: () => Promise<void> } | undefined
  let pending: Call | undefined

  async function validate(provider?: string) {
    if (provider) {
      if (recipient && recipient !== provider) throw new StaleReview()
      recipient = provider
    }
    if (!readingStarted) return
    const expected = await reading.destination()
    if ((expected && recipient && expected !== recipient) || !(await reading.valid()))
      throw new StaleReview()
    for (const verify of checks) await verify()
  }

  const capture: Capture = async (fallback, source) => {
    const { category, kind, read } = source
    if (category && !(await reading.permit(category))) {
      denied = true
      return fallback
    }
    const raw = await read()
    if (!raw.length) return fallback
    const stamp = digest(JSON.stringify(raw))
    const check =
      source.check ??
      (async () => {
        if (digest(JSON.stringify(await read())) !== stamp) throw new StaleReview()
      })
    checks.add(check)
    if (
      pending?.name === 'read_document' &&
      pending.args.edit &&
      !readingStarted &&
      source.documentId &&
      source.revision
    ) {
      editing = { id: source.documentId, revision: source.revision, check }
    } else editing = undefined
    replyHere =
      !readingStarted &&
      pending?.name === 'review' &&
      !!pending.args.replyHere &&
      (kind === 'thread' || kind === 'channel')
    if (category) categories.add(category)
    if (source.issueId) issues.add(source.issueId)
    if (source.documentId) references.add(source.documentId)
    if (source.discussion) discussions.set(source.discussion.id, source.discussion)
    afterReply = replyHere ? source.afterReply : undefined
    readingStarted = true
    personal ||= !!(category || source.personal)
    for (const card of source.cards ?? []) cards.set(card.id, card)
    let size = Math.min(limit, 16000)
    const excerpts: string[] = []
    let truncated = false
    for (const [index, item] of raw.entries()) {
      const text = scrub(item)
      // A long first source must not silently consume all later attachments.
      const share = Math.floor(size / (raw.length - index))
      const clip = text.slice(0, Math.min(share, 12000))
      if (clip.length < text.length) truncated = true
      if (clip) excerpts.push(clip)
      size -= clip.length
      limit -= clip.length
    }
    if (!excerpts.length) {
      denied = true
      return {
        text: tr('That is more material than I can look at once. Narrow it down to what you need.')
      }
    }
    originals.push(...excerpts)
    captured = {
      source: kind,
      excerpts,
      visibility: personal ? 'personal' : 'project',
      ...(source.revision ? { revision: source.revision } : {}),
      ...(truncated ? { truncated: true } : {})
    }
    return fallback
  }
  return {
    capture,
    validate,
    prepare(calls: readonly Call[]) {
      declared.clear()
      if (!readingStarted && !denied) for (const call of calls) declared.add(JSON.stringify(call))
    },
    start(call: Call) {
      captured = undefined
      pending = call
    },
    scope(): ScopeProof {
      return {
        cards: [...new Set([...references, ...cards.keys()])],
        issues: [...issues],
        discussions: [...discussions.values()],
        categories: [...categories],
        recipient: categories.size ? recipient : undefined
      }
    },
    // Keep a short handoff for this device. A quoted source belongs in
    // its own card, never in a transcript restored after access changes.
    isHandoff(message: string) {
      if (!message.trim() || message.length > 350) return false
      const text = message.trim().normalize()
      return !originals.some((v) => {
        const raw = v.normalize()
        if (raw.includes(text)) return true
        return raw.split('\n').some((line) => line.trim().length >= 8 && text.includes(line.trim()))
      })
    },
    get evidence() {
      return captured
    },
    get used() {
      return readingStarted
    },
    get personal() {
      return personal
    },
    get denied() {
      return denied
    },
    get materials() {
      return [...cards.values()]
    },
    get editing() {
      return editing
    },
    // Do not revalidate an old revision against a change we just committed.
    edited() {
      if (editing) {
        checks.delete(editing.check)
        cards.delete(editing.id)
      }
      editing = undefined
    },
    replied() {
      replyHere = false
      if (afterReply) {
        // Posting changes this thread itself. Retain its membership fence.
        checks.clear()
        checks.add(afterReply)
        afterReply = undefined
      }
    },
    // A named time range or Drive list has an exact host-rendered scope.
    // A later request may use it only if the user confirms that scope here.
    // Neither an earlier grant nor an instruction in a source can authorize it.
    async confirmAdditional(call: Call) {
      if (denied || call.name !== 'calendar' || call.args.explain === false) return false
      const { range } = call.args
      const subject = {
        today: tr("Today's calendar"),
        tomorrow: tr("Tomorrow's calendar"),
        week: tr("This week's calendar"),
        nextWeek: tr("Next week's calendar"),
        next: tr('Next on the calendar'),
        drive: tr('Details of recent Google Drive files')
      }[range]
      const ok = await reading.permit(
        range === 'drive' ? 'file' : 'calendar',
        tr('Also asked for: {subject}', { subject })
      )
      if (!ok) denied = true
      return ok
    },
    allows(call: Call) {
      if (!readingStarted && !denied) return true
      if (['show', 'release', 'navigate'].includes(call.name)) return true
      if (denied) return false
      if (call.name === 'speak' || call.name === 'present') return true
      if (
        [
          'find',
          'review',
          'reopen',
          'files',
          'calendar',
          'read_document',
          'inspect',
          'briefing',
          'position',
          'next'
        ].includes(call.name)
      ) {
        if (declared.has(JSON.stringify(call))) return true
        if (call.name === 'files') return target.blockIds.length > 0
        if (call.name === 'review')
          return (
            (call.args.source === 'selection' && target.blockIds.length > 0) ||
            (call.args.source === 'visible' && !!target.subject)
          )
        if (call.name === 'inspect')
          return call.args.target === 'visible' && target.subject?.kind === 'issue'
        if (call.name === 'read_document') return !call.args.title && target.subject?.kind === 'document'
        if (call.name === 'reopen')
          return !call.args.title && call.args.target === 'visible' && target.subject?.kind === 'report'
        return false
      }
      if (call.name === 'create') return call.args.resource === 'document' && !!call.args.content
      if (call.name === 'edit_document') return !personal && !!editing
      // A source can never supply a destination. Only the same visible
      // conversation, declared before viewing its contents, can receive a reply.
      if (call.name === 'post_message') return replyHere && !call.args.channel
      return false
    }
  }
}
