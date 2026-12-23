import type { AssistantLink, AssistantSubject, BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { editDocument, readDocument } from './edit-document.ts'
import { postMessage } from './post-message.ts'
import type { Capture } from './turn-sources.ts'
import type { AssistantTools } from './index.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { localDay } from '../apps/clock.ts'
import { produce } from './artifacts.ts'
import { browse } from '../browser/index.ts'
import { proposeStyle } from './style.ts'
import { board } from '../desk/board.ts'
import { membership } from '../security/identity.ts'
import { resourceAction, projectNeeded } from './commands.ts'
import { issueFields, resolveIssue } from './issue-fields.ts'
import { issueBriefing, type IssuePage } from './issue-briefing.ts'
import { runDelegation, issueReading } from './delegation.ts'
import { fileAction } from './files.ts'
import { calendarAction } from './personal.ts'
import { discussion, discussionEvidence, verifyDiscussion } from './subject.ts'
import { selectedMaterials, checkMaterials, StaleReview } from './materials.ts'
import { findReport, contentForModel, report, localReport, substantial } from './reports.ts'
import { runSession } from './sessions.ts'
import { modelMayRead, projectRules, scrub, type Inference } from './model.ts'
import { quoted, type Answer } from './grounding.ts'
import { absoluteDay, type Call, type Arguments } from './toolkit.ts'

export type Turn = {
  text: string
  tools?: AssistantTools
  terminalId?: string
  signal?: AbortSignal
  /** The caller tells the user what a list says, so it is not saved as a report. */
  told?: boolean
  capture?: Capture
  nominate?: (topic: string) => Promise<boolean>
  subject?: AssistantSubject
  blockIds: string[]
  addresses?: string[]
  gitStatus?: (a: Actor, p: string, task: 'status') => Promise<Answer | undefined>
  last?: AssistantLink
  page?: IssuePage
  results?: AssistantLink[]
  sources?: BoardCard[]
  issues?: AssistantLink[]
  reading: import('./read-access.ts').ReadSession
  model: Inference
  writeMemo: (project: string, title: string) => Promise<Answer>
  /** Hears how a change is taken back. */
  undoable?: (change: import('./undo.ts').Change) => void
}
export type Result = { answer: Answer; refused?: boolean; page?: IssuePage; facts?: unknown }
const missing = (): Answer => ({
  text: tr('Point at just one thing. You can open it on the screen or tell me its name.')
})

function view(p: string, name: Arguments<'navigate'>['view'], last?: AssistantLink): Answer {
  const views = {
    search: tr('Search everything'),
    inbox: tr('Inbox'),
    issues: tr('Issue'),
    channels: tr('Channel'),
    arcadia: tr('Arcadia'),
    apps: tr('Apps'),
    studio: tr('Character studio§title')
  }
  const settings = {
    brain: tr('Aibo settings'),
    appearance: tr('Character on screen'),
    agents: tr('Session agents'),
    voice: tr('Voice settings')
  }
  const link: AssistantLink | undefined =
    name === 'recent'
      ? last
      : name === 'home'
        ? p
          ? { kind: 'board', projectId: p, label: tr('Project home') }
          : undefined
        : name === 'brain' || name === 'appearance' || name === 'agents' || name === 'voice'
          ? { kind: 'settings', page: name, label: settings[name] }
          : { kind: 'section', section: name, label: views[name] }
  return link ? { text: tr('You can see it here.'), links: [link], reveal: true } : missing()
}

async function materials(
  ctx: Context,
  a: Actor,
  p: string,
  input: Turn,
  source: 'visible' | 'selection' | 'recent' | 'board' | 'latest'
) {
  const { subject, last, blockIds } = input
  if (source === 'latest') return { cards: [], excerpts: false }
  const ref = source === 'visible' ? subject : last
  const ids =
    source === 'selection'
      ? blockIds
      : ref && (ref.kind === 'report' || ref.kind === 'document' || ref.kind === 'board') && ref.id
        ? [ref.id]
        : []
  const all = await board(ctx, a, p)
  const entries = new Map(all.map((c) => [c.id, c]))
  const origins =
    source === 'board'
      ? all.filter((c) => !c.personal && c.cardType !== 'anchor')
      : ids.map((id) => entries.get(id)).filter((v): v is BoardCard => !!v)
  if (source === 'visible' && (ref?.kind === 'document' || ref?.kind === 'report')) {
    const row = origins[0]
    const correct =
      row &&
      (ref.kind === 'document'
        ? row.payload.documentId === ref.id
        : row.cardType === 'artifact' &&
          row.payload.artifactType === 'document' &&
          !row.payload.documentId)
    if (!correct) fail(404, 'unknown_' + ref.kind)
  }
  if (!origins.length || (source !== 'board' && origins.length !== ids.length)) return
  if (origins.length > 24) return
  const cards = await selectedMaterials(ctx, a, p, origins)
  return {
    cards,
    excerpts: cards.some((c, i) => (c.cardType === 'material' && c !== origins[i]) || !!c.personal)
  }
}

// Keep the user-visible fallback separate from the evidence. The latter
// returns to the open task and cannot itself be decoded as an action.
async function reviewIssue(
  ctx: Context,
  a: Actor,
  p: string,
  input: Turn,
  info: Answer,
  ref: string,
  read: () => Promise<Answer>
) {
  if (!input.capture) return info
  const { restricted, excerptForRead, discussion: origin } = await issueReading(ctx, a, p, ref)
  return input.capture(info, {
    kind: 'issue',
    issueId: ref,
    discussion: origin,
    category: restricted ? 'channel' : undefined,
    read: async () => {
      const original = await excerptForRead()
      const current = await read()
      if (!current.links?.length) return []
      // A promoted issue must use the live conversation, never stale copied text.
      return original === undefined ? [current.text] : [original]
    }
  })
}
async function review(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  input: Turn,
  options: Arguments<'review'>
): Promise<Answer> {
  const { subject, model, text, last } = input
  const visible = options.source === 'visible'
  if (visible && subject && (subject.kind === 'thread' || subject.kind === 'channel')) {
    const info = await discussion(ctx, a, p, subject, false)
    if (!input.capture) return info
    return input.capture(info, {
      kind: subject.kind,
      discussion: subject,
      afterReply: () => verifyDiscussion(ctx, a, p, subject),
      read: () => discussionEvidence(ctx, a, p, subject),
      category: subject.joinedAt === null ? undefined : 'channel'
    })
  }
  if (
    (visible && subject?.kind === 'issue') ||
    (options.source === 'recent' && last?.kind === 'issue')
  ) {
    const ref =
      visible && subject?.kind === 'issue' ? subject.id : last?.kind === 'issue' ? last.id : undefined
    const read = () =>
      issueFields(
        ctx,
        a,
        p,
        {
          name: 'inspect',
          args: {
            target: visible ? 'visible' : 'recent',
            fields: ['summary', 'state', 'assignee', 'dueDate', 'priority']
          }
        },
        {
          requireVisible: true,
          visible: subject?.kind === 'issue' ? subject.id : undefined,
          recent: last?.kind === 'issue' ? last.id : undefined
        }
      )
    const info = await read()
    if (!ref || !info.links?.length) return info
    return reviewIssue(ctx, a, p, input, info, ref, read)
  }
  const available = await materials(ctx, a, p, input, options.source)
  if (!available) return { text: tr('Choose between 1 and 24 documents or materials to look at.') }
  const { cards, excerpts } = available
  if (
    cards.some((c) => c.cardType === 'anchor' || ['thread', 'drive'].includes(String(c.payload.refType)))
  )
    return quoted(cards)
  const structured = options.format === 'report'
  const fallback = quoted(cards)
  if (input.capture) {
    return input.capture(fallback, {
      kind: 'materials',
      cards,
      category:
        cards.some((c) => c.personal || c.payload.attachmentId || c.cardType === 'artifact') || excerpts
          ? 'file'
          : undefined,
      read: async () => {
        await checkMaterials(ctx, a, p, cards)
        return cards.map(contentForModel)
      },
      check: () => checkMaterials(ctx, a, p, cards)
    })
  }
  // A single-action adapter has no continuation callback. It can still
  // produce the explicitly requested standalone report.
  const permitted = await modelMayRead(cards, excerpts, input.reading)
  const context = permitted ? await projectRules(ctx, a, p) : ''
  await checkMaterials(ctx, a, p, cards)
  if (!permitted) {
    const summary = structured ? localReport(cards) : undefined
    return summary ? report(ctx, a, p, id, text, summary, cards, 'selection') : fallback
  }
  const body = await model(a, {
    prompt: text,
    references: cards.map(contentForModel),
    fallback: fallback.text,
    history: [],
    purpose: structured ? 'report' : undefined,
    context
  })
  await checkMaterials(ctx, a, p, cards)
  if (!body) return { text: tr('I read the material but no model is connected, so nothing was saved.') }
  if (options.format !== 'speech' && (substantial(body) || (structured && body.trim().startsWith('#'))))
    return report(ctx, a, p, id, text, body, cards, 'model')
  return options.format === 'speech' ? { text: body } : { text: body, links: fallback.links }
}

// Only existing scoped services can read or change an object. The model can
// refer to results by ordinal, never inject an arbitrary row id or callback.
export async function runTool(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  call: Call,
  input: Turn
): Promise<Result> {
  const { subject, last, model, text } = input
  const done = (answer: Answer): Result => ({ answer })
  await membership(ctx.db, a, a.workspaceId, true, p || undefined)
  if (call.name === 'post_message') return postMessage(ctx, a, p, id, call.args, input)
  if (call.name === 'create' || call.name === 'find') {
    const i =
      call.name === 'create'
        ? {
            resource: call.args.resource,
            verb: 'create' as const,
            name: call.args.name,
            workspace: call.args.workspace,
            access: call.args.access,
            canvas: call.args.canvas,
            content: call.args.content
          }
        : {
            resource: call.args.resource,
            verb: call.args.open ? ('open' as const) : ('list' as const),
            name: call.args.name,
            workspace: call.args.workspace
          }
    if (call.name === 'find' && i.resource === 'issue' && !i.name && p)
      return issueBriefing(ctx, a, p, id, { name: 'briefing', args: {} }, subject, undefined, input.told)
    const result = await resourceAction(ctx, a, p || undefined, id, i, input.writeMemo)
    if (i.verb === 'create' && i.resource === 'issue' && result.links?.[0]?.kind === 'issue')
      result.reveal = true
    return done(result)
  }
  if (call.name === 'navigate') return done(view(p, call.args.view, last))
  if (call.name === 'remember') {
    if (await input.nominate?.(call.args.topic))
      return done({
        text: tr(
          "Kept as something to remember. If it comes up again, I'll ask whether to make it a rule."
        )
      })
    return { answer: { text: tr("This talk wasn't kept as something to remember.") }, refused: true }
  }
  if (call.name === 'preference') return done(await proposeStyle(ctx, a, p, id, call.args.style))
  if (call.name === 'show') {
    const link =
      input.results?.[(call.args.index ?? 1) - 1] ?? (!call.args.index ? input.last : undefined)
    if (!link) return done(missing())
    const target =
      link.kind === 'board' && link.id
        ? { tabId: 'board', blockId: link.id }
        : link.kind === 'issue'
          ? { tabId: 'issues', blockId: link.id }
          : undefined
    return done({ text: tr('Opened it.'), links: [link], target, reveal: true })
  }
  if (call.name === 'speak') return done({ text: scrub(call.args.text) })
  if (call.name === 'release') return done({ text: tr('No longer highlighted.') })
  if (!p) return { answer: await projectNeeded(ctx, a), refused: true }
  if (call.name === 'orca' || call.name === 'terminal') {
    if (call.name === 'terminal' && call.args.number && !input.terminalId)
      return { answer: { text: tr('Look first at which terminals this work area has.') }, refused: true }
    const result =
      call.name === 'orca'
        ? await input.tools?.orca?.(a, p, call.args, input.signal)
        : await input.tools?.terminal?.(
            a,
            p,
            { action: call.args.action, id: input.terminalId },
            input.signal
          )
    return (
      result ?? { answer: { text: tr("Orca and the terminal can't be reached here.") }, refused: true }
    )
  }
  if (call.name === 'edit_document') return editDocument(ctx, a, p, id, call.args, input)
  if (call.name === 'read_document') {
    const read = () => readDocument(ctx, a, p, call.args.title, input)
    const doc = await read()
    if (!doc) return { answer: missing(), refused: true }
    const cards = await board(ctx, a, p, false, [doc.id])
    if (cards.length !== 1) return { answer: missing(), refused: true }
    const answer: Answer = {
      text: tr('Opened the document “{title}”.', { title: doc.title }),
      links: [
        {
          kind: 'document',
          projectId: p,
          id: doc.id,
          label: doc.title || tr('Untitled'),
          mode: doc.mode
        }
      ],
      reveal: true
    }
    return done(
      input.capture
        ? await input.capture(answer, {
            kind: 'document',
            cards,
            documentId: doc.id,
            revision: doc.revision,
            read: async () => [doc.title + '\n' + doc.markdown],
            check: async () => {
              const current = await read()
              if (!current || current.id !== doc.id || current.revision !== doc.revision)
                throw new StaleReview()
            }
          })
        : answer
    )
  }
  if (call.name === 'web') {
    const address = input.addresses?.[call.args.address - 1]
    return done(
      address ? await browse(ctx, a, p, id, address) : { text: tr('Tell me the address to open now.') }
    )
  }
  if (call.name === 'present') {
    const markdown = call.args.markdown
    const body = markdown.startsWith('# ') ? markdown : '# ' + call.args.title + '\n\n' + markdown
    const output = await report(
      ctx,
      a,
      p,
      id,
      call.args.title,
      body,
      input.sources ?? [],
      'model',
      input.issues ?? input.results
    )
    return done({ ...output, reveal: true })
  }
  const source = {
    requireVisible: true,
    visible: subject?.kind === 'issue' ? subject.id : undefined,
    recent: last?.kind === 'issue' ? last.id : undefined
  }
  switch (call.name) {
    case 'briefing':
    case 'position':
    case 'next':
      return issueBriefing(ctx, a, p, id, call, subject, input.page, input.told)
    case 'inspect':
    case 'update': {
      const read = () => issueFields(ctx, a, p, call, source)
      const { refused, ...answer } = await read()
      const link = answer.links?.[0]
      if (
        call.name === 'inspect' &&
        call.args.fields?.includes('summary') &&
        link?.kind === 'issue' &&
        !refused
      )
        return done(await reviewIssue(ctx, a, p, input, answer, link.id, read))
      return { answer, refused }
    }
    case 'promote':
      if (subject?.kind !== 'thread')
        return done({ text: tr('Open the thread with the message to link to an issue.') })
      return done(await discussion(ctx, a, p, subject, true))
    case 'delegate': {
      const thread = call.args.target === 'thread'
      if (
        thread &&
        subject?.kind === 'thread' &&
        subject.joinedAt !== null &&
        !(await input.reading.enabled())
      ) {
        const summary = await discussion(ctx, a, p, subject, false)
        return done({
          ...summary,
          text: tr("The private original wasn't passed on. {text}", { text: summary.text })
        })
      }
      const row = thread ? undefined : await resolveIssue(ctx, a, p, call.args.target, source)
      if (!thread && !row && !['visible', 'recent'].includes(call.args.target))
        return done({
          text: tr("Couldn't find issue {target} in this project. Check the number and the trash.", {
            target: call.args.target
          })
        })
      const ref = thread ? (subject?.kind === 'thread' ? subject.id : undefined) : row?.id
      return done(
        ref
          ? await runDelegation(
              ctx,
              a,
              p,
              id,
              {
                kind: thread ? 'thread' : 'issue',
                id: ref,
                instruction: text,
                joinedAt: thread && subject?.kind === 'thread' ? subject.joinedAt : undefined
              },
              model,
              id,
              input.reading
            )
          : missing()
      )
    }
    case 'reopen': {
      const answer = await findReport(
        ctx,
        a,
        p,
        call.args,
        call.args.target === 'visible' ? subject : last
      )
      const link = answer.links?.[0]
      if (!input.capture || !call.args.read || link?.kind !== 'report') return done(answer)
      const result = await materials(ctx, a, p, { ...input, last: link }, 'recent')
      if (!result) return { answer: missing(), refused: true }
      const { cards } = result
      return done(
        await input.capture(answer, {
          kind: 'report',
          category: 'file',
          cards,
          read: async () => cards.map((c) => String(c.payload.text ?? '')),
          check: () => checkMaterials(ctx, a, p, cards)
        })
      )
    }
    case 'files': {
      const { explain, ...args } = call.args
      const capture = input.capture
      return done(
        await fileAction(
          ctx,
          a,
          p,
          args,
          input.blockIds,
          capture && explain !== false
            ? async (answer, excerpts, cards) =>
                capture(answer, {
                  kind: 'file',
                  category: 'file',
                  cards,
                  read: async () => excerpts,
                  check: () => checkMaterials(ctx, a, p, cards)
                })
            : undefined
        )
      )
    }
    case 'calendar': {
      const { range, detail, start } = call.args
      const capture = input.capture
      return done(
        await calendarAction(
          ctx,
          a,
          p,
          {
            drive: range === 'drive',
            next: range === 'next' || !!call.args.onlyNext,
            requested: range === 'next' || range === 'drive' ? undefined : range,
            detail: !!detail || !!start,
            offset: (start ?? 1) - 1
          },
          capture && call.args.explain !== false
            ? (answer) =>
                capture(answer, {
                  kind: range === 'drive' ? 'drive' : 'calendar',
                  category: range === 'drive' ? 'file' : 'calendar',
                  read: async () => [answer.text]
                })
            : undefined
        )
      )
    }
    case 'artifact': {
      const source = input.blockIds.length
        ? 'selection'
        : call.args.source === 'visible'
          ? 'visible'
          : undefined
      if (!source && call.args.source === 'selection') return done(missing())
      const values = source ? await materials(ctx, a, p, input, source) : { cards: [], excerpts: false }
      if (!values) return done(missing())
      return done(
        await produce(ctx, a, p, id, call.args, values.cards, model, values.excerpts, input.reading)
      )
    }
    case 'git_status':
      return done(
        (await input.gitStatus?.(a, p, 'status')) ?? {
          text: tr("The terminal of this work area isn't connected.")
        }
      )
    case 'work': {
      const { action, day } = call.args
      const target = call.args.source ?? (input.blockIds.length ? 'selection' : 'latest')
      const items = await materials(ctx, a, p, input, target)
      if (!items) return done(missing())
      const task =
        action === 'start'
          ? {
              kind: action,
              title: call.args.title && scrub(call.args.title),
              goal: scrub(text).slice(0, 1500)
            }
          : {
              kind: action,
              day: day ? absoluteDay(day, localDay(new Date())) : undefined,
              instruction: scrub(text)
            }
      return done(
        await runSession(ctx, a, p, id, task, items.cards, items.excerpts, model, input.reading)
      )
    }
    case 'review':
      return done(await review(ctx, a, p, id, input, call.args))
  }
}
