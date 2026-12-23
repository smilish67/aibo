import { visibility, type ScopeProof } from './source-history.ts'
import { installDrafts } from './drafts.ts'
import { installReadAccess } from './read-access.ts'
import { createHash, randomUUID } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { z } from 'zod'
import {
  Id,
  spotlightDuration,
  type BoardCard,
  type AssistantLink,
  AssistantSubject,
  InstructionResult
} from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context, type Module } from '../contract.ts'
import { access, projectRoot, audience, lockProject, inArea } from '../desk/access.ts'
import { announceCard, board, insertCard } from '../desk/board.ts'
import { digest, membership } from '../security/identity.ts'
import { message, replyToMention } from '../work/messages.ts'
import { mentionAnswer } from './mentions.ts'
import { inference, scrub, type Inference, type Dialogue } from './model.ts'
import type { Answer } from './grounding.ts'
import { StaleReview } from './reports.ts'
import type { IssuePage } from './issue-briefing.ts'
import { planner, type Planner } from './brain-tools.ts'
import { answered, earlierAnswer, earlierTurns, installConversation, saveTurn } from './conversation.ts'
import { perform, activeSession } from './perform.ts'
import { feedback, conversationKey, respond, seat, type Emit } from './progress.ts'
import { onlookers, type Seen } from './onlookers.ts'
import { conversationTurns, type TurnControl } from './turns.ts'
import { runDelegation } from './delegation.ts'
import { embedded, operator } from '../desktop/host.ts'
import { PcError } from '../desktop/pc.ts'
import { viaPhone } from '../desktop/door.ts'
import { phoneAccess } from '../desktop/phone.ts'
import { workSessions } from '../desktop/work-sessions.ts'
import { addressesIn } from '../browser/addresses.ts'
import { installStyle } from './style.ts'
import { installAsks } from './asks.ts'
import { installSpeaking } from './speaking.ts'
import { installPreviews } from './page-preview.ts'
import { Touch } from './hands.ts'
import { live } from './live.ts'
import { connection } from '../agents/connection.ts'
import { loadSkills } from './skills.ts'
import { handedOver } from './subject.ts'

const prompt = z
  .string()
  .trim()
  .min(1)
  .max(32768)
  .refine((s) => !/^\d{6}$/.test(s) && !s.includes('\0'))
const request = z.strictObject({
  id: Id,
  projectId: Id,
  prompt,
  blockIds: z.array(Id).max(256).default([]),
  subject: AssistantSubject.optional(),
  delegation: z.strictObject({ kind: z.enum(['issue', 'thread']), id: Id }).optional()
})
type Input = z.infer<typeof request> & {
  /** The app speaks to Aibo about something it looks after. Nobody asked anything. */
  news?: true
}
export type AssistantTools = Partial<import('./terminal.ts').TerminalTools> & {
  read?: (a: Actor, p: string, task: 'status') => Promise<Answer | undefined>
}
async function writeMemo(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  payload: Record<string, unknown>
) {
  await ctx.security.guard(a, {
    tier: 1,
    action: 'board.add',
    projectId: p,
    label: tr('Add material to the board')
  })
  const result = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, p)
    const prior = await tx.one<{ created_by: string; payload_json: string; card_type: string }>(
      sql`SELECT created_by,card_type,payload_json FROM board_cards WHERE id=${id} AND project_id=${p}`
    )
    if (prior) {
      if (
        prior.created_by !== a.user.id ||
        prior.card_type !== 'material' ||
        prior.payload_json !== JSON.stringify(payload)
      )
        fail(409, 'idempotency_conflict')
      return
    }
    return insertCard(tx, a, p, { id, cardType: 'material', payload })
  })
  if (result) await announceCard(ctx, a, result)
  return {
    text: tr('Left “{title}” on the board.', { title: String(payload.title) }),
    links: [
      {
        kind: 'board' as const,
        id,
        projectId: p,
        label: String(payload.title || tr('Note')).slice(0, 240)
      }
    ],
    target: { tabId: 'board', blockId: id }
  }
}
async function select(ctx: Context, a: Actor, p: string, ids: string[]) {
  const cards = await board(ctx, a, p)
  const entries = new Map(cards.map((c) => [c.id, c]))
  return ids.length ? [...new Set(ids)].map((id) => entries.get(id) ?? fail(404, 'unknown_card')) : cards
}
async function notify(ctx: Context, a: Actor, p: string, answer: Answer, requestId?: string) {
  const { text, anchorId, target } = answer
  // The words reach every place where the person has this conversation open. Only the
  // place they were asked at follows Aibo around.
  const device = { ...audience(a), deviceId: a.deviceId }
  const everywhere = seat(a) === a.deviceId ? device : audience(a)
  await ctx.security.publish(everywhere, {
    type: 'aibo:reply',
    requestId,
    links: answer.links,
    projectId: p,
    ...(a.areaId ? { areaId: a.areaId } : {}),
    text,
    anchorId
  })
  if (target)
    await ctx.security.publish(device, {
      type: 'aibo:spotlight',
      ...(requestId ? { requestId } : {}),
      areaId: a.areaId ?? 'main',
      projectId: p,
      ...target,
      durationMs: spotlightDuration
    })
}
const signalled = (error: unknown) => (error as Error | undefined)?.name === 'AbortError'
function prune<K, V>(map: Map<K, V>, max: number) {
  while (map.size > max) map.delete(map.keys().next().value!)
}
export function assistant(tools: AssistantTools = {}, engine?: Inference, decide?: Planner): Module {
  return async (ctx) => {
    const model = engine ?? inference(ctx)
    const choose: Planner =
      decide ??
      (engine
        ? async (a, d) => {
            const text = await engine(a, {
              prompt: d.prompt,
              history: d.history,
              context: d.style ?? '',
              fallback: '',
              references: []
            })
            return text ? { name: 'reply', text } : null
          }
        : planner(ctx))
    const readSession = installReadAccess(ctx)
    const playback = feedback(ctx)
    const pages = new Map<string, { page: IssuePage; at: number }>()
    const pageKey = (sid: string, reportId: string) => sid + '/report/' + reportId
    const history = new Map<string, Dialogue['history']>()
    const last = new Map<string, { link?: AssistantLink; page?: IssuePage; at: number }>()
    const cache = new Map<
      string,
      { sid: string; hash: string; work?: Promise<Answer>; proof?: ScopeProof; expires: number }
    >()
    const turns = conversationTurns()
    const ask = installAsks(ctx)
    const looking = onlookers()
    installSpeaking(ctx)
    installPreviews(ctx)
    // A test supplies its own planner. Otherwise the agent itself is Aibo: on a PC the one its
    // owner chose, on a server the model that is set for it.
    const companion =
      !decide && !engine && connection()
        ? live(ctx, await loadSkills(undefined, !embedded()))
        : undefined
    const closing = new Set<() => void>()
    ctx.app.addHook('preClose', async () => {
      for (const over of closing) over()
      turns.close()
    })
    installStyle(ctx)
    installDrafts(ctx)
    installConversation(
      ctx,
      (actor, project) => {
        const sid = conversationKey(actor, project)
        turns.clear(sid)
        choose.clear?.(sid)
        companion?.clear(sid)
        playback.clear(sid)
        for (const v of cache.values()) if (v.sid === sid) v.work = undefined
        history.delete(sid)
        last.delete(sid)
        for (const key of pages.keys()) if (key.startsWith(pageKey(sid, ''))) pages.delete(key)
      },
      readSession.settings
    )
    async function answer(
      a: Actor,
      data: Input,
      sessionId: string,
      foreground: boolean,
      control: TurnControl,
      emit?: Emit
    ): Promise<Answer> {
      const { signal } = control
      const reading = readSession(a, signal, emit)
      const foregroundStream: Emit | undefined = emit
        ? (frame) => {
            if (
              control.current() ||
              frame.type === 'release' ||
              frame.type === 'read-access' ||
              frame.type === 'answered'
            )
              emit(frame)
          }
        : undefined
      const scopedModel: Inference = async (actor, dialogue) => {
        signal.throwIfAborted()
        await activeSession(ctx, a, data.projectId)
        if (!(await reading.valid())) return null
        const response = await model(actor, { ...dialogue, recipient: await reading.destination() })
        if (!(await reading.valid())) return null
        signal.throwIfAborted()
        await activeSession(ctx, a, data.projectId)
        return response
      }
      const { projectId: p, prompt: text, blockIds } = data
      const sid = conversationKey(a, p)
      const topic = (history.get(sid) ?? []).slice()
      const previous = control.overlapping ? undefined : last.get(sid)
      const prior = previous && Date.now() - previous.at < 900000 ? previous : undefined
      const visible = data.subject?.kind === 'report' ? data.subject.id : undefined
      const stored = visible ? pages.get(pageKey(sid, visible)) : undefined
      const issuePage = visible
        ? stored && Date.now() - stored.at < 900000
          ? stored.page
          : undefined
        : prior?.page
      const record = async (role: 'user' | 'assistant' | 'tool', body: string) =>
        p && ctx.hooks.transcript?.(a, sessionId, { role, text: scrub(body), projectId: p })
      await activeSession(ctx, a, p)
      if (blockIds.length) await select(ctx, a, p, blockIds)
      const { masked, addresses } = addressesIn(text)
      let nominate: ((topic: string) => Promise<boolean>) | undefined
      const bindCandidate = (offer: NonNullable<typeof nominate>) => {
        nominate = offer
      }
      if (p)
        await ctx.hooks.transcript?.(a, sessionId, {
          // Nobody's words. They must not teach Aibo anything about the person.
          role: data.news ? 'tool' : 'user',
          text: scrub(masked),
          projectId: p,
          ...(!data.news && !data.delegation && !blockIds.length && !addresses.length
            ? { bindCandidate }
            : {})
        })
      let resolved: Answer
      let restricted = true
      let display: ScopeProof | undefined
      let finalContext: string | undefined
      let link: AssistantLink | undefined
      let page: IssuePage | undefined
      let clearReference = false
      let own: Awaited<ReturnType<NonNullable<typeof companion>['run']>>
      try {
        if (
          (own = await companion?.run(a, p, {
            id: sessionId,
            text,
            news: data.news,
            handed: !!data.delegation,
            tools,
            // The agent itself looks into what is handed to it, and says what it found.
            subject: data.delegation ? await handedOver(ctx.db, a, data.delegation) : data.subject,
            blockIds,
            last: prior?.link,
            scope: sid,
            history: topic,
            signal,
            emit: foregroundStream,
            feedback: playback,
            ask,
            reading,
            record: (name) => record('tool', tr('Aibo tool · {name}', { name })),
            recall: () => earlierTurns(ctx, a, p),
            asked: () => looking.asking(a.user.id, a.workspaceId)
          })) &&
          // A permission that was withdrawn while it was at work takes the answer with it.
          !(await reading.valid())
        ) {
          companion!.clear(sid)
          own = undefined
          throw new StaleReview()
        }
        if (own) {
          resolved = own.answer
          // On a server an answer to which something private was read is for the one who asked, and
          // not for its files.
          restricted = !embedded() && (await reading.destination()) !== undefined
          link = own.link
        } else if (data.news) fail(409, 'companion_unavailable')
        else if (data.delegation) {
          control.release()
          resolved = await runDelegation(
            ctx,
            a,
            p,
            sessionId,
            { ...data.delegation, instruction: masked },
            scopedModel,
            sessionId,
            reading
          )
          link = resolved.links?.[0]
          await record('tool', tr('Check the review'))
        } else {
          const outcome = await perform(ctx, a, p, sessionId, {
            text: masked,
            addresses,
            tools,
            gitStatus: tools.read,
            subject: data.subject,
            blockIds,
            last: prior?.link,
            page: issuePage,
            model: scopedModel,
            control,
            scope: sid,
            history: topic,
            signal,
            emit: foregroundStream,
            feedback: playback,
            choose,
            reading,
            nominate: async (topic) => control.current() && !!nominate && (await nominate(topic)),
            record: (name) => record('tool', tr('Aibo tool · {name}', { name })),
            saveMemo: (id, project, value) =>
              writeMemo(ctx, a, project, id, { title: value.slice(0, 80), text: value })
          })
          resolved = outcome.answer
          restricted = outcome.restricted || addresses.length > 0
          if (!addresses.length) display = outcome.display
          const pending = cache.get(sessionId)
          if (pending && outcome.scopeProof) pending.proof = outcome.scopeProof
          finalContext = outcome.finalContext
          link = outcome.link
          page = outcome.page
          clearReference = outcome.clearReference
        }
      } catch (error) {
        if (!(error instanceof StaleReview)) throw error
        resolved = {
          text: tr(
            "The material or the session changed during the review, so the result wasn't saved. Look at the material as it is now."
          )
        }
      }
      signal.throwIfAborted()
      await activeSession(ctx, a, p)
      if (page?.reportId) {
        pages.set(pageKey(sid, page.reportId), { page, at: Date.now() })
        prune(pages, 200)
      }
      if (control.current() && (link || page)) {
        last.set(sid, { link, page, at: Date.now() })
        prune(last, 200)
      } else if (control.current() && clearReference) last.delete(sid)
      // Streaming clients opt into live guidance. Other API consumers still
      // receive one scoped spotlight per request and decide which to follow.
      if (emit && !control.current()) resolved = { ...resolved, target: undefined, reveal: false }
      if (resolved.target)
        await record(
          'tool',
          tr('Reference {tabId} {note}', {
            tabId: resolved.target.tabId,
            note: resolved.target.blockId ?? ''
          })
        )
      if (!own) restricted ||= !!resolved.anchorId
      await record(
        'assistant',
        restricted ? tr('Looked at the chosen material and answered.') : resolved.text
      )
      if (!restricted && control.current()) {
        topic.push(...(data.news ? [] : [{ role: 'user' as const, content: scrub(text) }]), {
          role: 'assistant',
          content: scrub(finalContext ?? resolved.text).slice(0, 8000)
        })
        history.set(sid, topic.slice(-10))
        prune(history, 200)
      }
      signal.throwIfAborted()
      try {
        await saveTurn(
          ctx,
          a,
          p,
          {
            id: data.id,
            prompt: data.news ? '' : text,
            reply: resolved,
            restricted: restricted && !display,
            access: display,
            own: !!own,
            trail: own?.trail
          },
          signal
        )
      } catch {
        await ctx.security
          .publish(
            { ...audience(a), ...{ deviceId: a.deviceId } },
            {
              type: 'auth:notice',
              label: tr("Couldn't save this talk. Check the free space.")
            }
          )
          .catch(() => {})
      }
      signal.throwIfAborted()
      if (p) await notify(ctx, a, p, resolved, foreground ? data.id : undefined)
      return resolved
    }
    // A person who put the PC and the phone away hears from Aibo on the phone.
    const phone = phoneAccess(ctx)
    phone?.hooks.waiting.push((userId) => looking.asking(userId).length)
    async function write(a: Actor, p: string, tag: string, body: string) {
      if (!phone?.on) return
      const row = await ctx.db
        .one<{ name: string }>(
          sql`SELECT name FROM characters WHERE workspace_id=${a.workspaceId} AND is_active=1`
        )
        .catch(() => undefined)
      await phone.notify(a.user.id, { title: row?.name ?? tr('Aibo'), body, tag, to: 'aibo/' + p })
    }
    const carry =
      (a: Actor, p: string, emit: Emit): Emit =>
      (frame) => {
        emit(frame)
        if (frame.type !== 'ask' || !phone?.on) return
        const { id, title, detail } = frame
        // Whoever is there answers within a moment.
        setTimeout(() => {
          if (looking.waits(id))
            void write(a, p, 'ask-' + id, [title, detail].filter(Boolean).join('\n'))
        }, 2500).unref()
      }
    const turnId = (sid: string, id: string) => 'turn-' + digest(sid + '\\n' + id)
    async function dispatch(a: Actor, d: Input, foreground = false, emit?: Emit) {
      const sid = conversationKey(a, d.projectId)
      const id = turnId(sid, d.id)
      const hash = digest(JSON.stringify(d))
      const existing = cache.get(id)
      if (existing && existing.expires > Date.now()) {
        if (!existing.work || existing.hash !== hash) fail(409, 'idempotency_conflict')
        const result = await existing.work
        if (
          existing.proof &&
          !(await visibility(ctx, a, d.projectId, readSession.settings)(existing.proof))
        )
          fail(409, 'idempotency_conflict')
        return result
      }
      const about = {
        id: d.id,
        prompt: d.news ? '' : d.prompt,
        by: a.deviceId,
        workspaceId: a.workspaceId,
        userId: a.user.id,
        projectId: d.projectId,
        areaId: a.areaId
      }
      const shown = companion && looking.begin(sid, about, emit)
      const work = turns.run(sid, (control) =>
        answer(a, d, id, foreground, control, shown ? carry(a, d.projectId, shown.emit) : emit)
      )
      void work.then(
        (result) => {
          shown?.end(result)
          // What the app itself brought up has a notification of its own.
          if (shown && !d.news && result.text) void write(a, d.projectId, 'turn-' + sid, result.text)
        },
        (error) =>
          shown?.end({
            failed:
              typeof error?.code === 'string' ? error.code : signalled(error) ? 'stopped' : 'failed'
          })
      )
      cache.set(id, { sid, hash, work, expires: Date.now() + 900000 })
      prune(cache, 1000)
      try {
        return await work
      } catch (error) {
        if (cache.get(id)?.work === work) cache.delete(id)
        throw error
      }
    }
    async function deliver(a: Actor, d: Input, emit?: Emit) {
      // A request that comes again long afterwards, or after a restart, is not done a second time.
      const recent = cache.get(turnId(conversationKey(a, d.projectId), d.id))
      const before =
        recent && recent.expires > Date.now()
          ? undefined
          : await earlierAnswer(ctx, a, d.projectId, d.id)
      if (before !== undefined)
        return InstructionResult.parse({ id: d.id, text: before || tr('This is done already.') })
      const { text, anchorId, links, reveal } = await dispatch(a, d, true, emit)
      return InstructionResult.parse({
        id: d.id,
        text,
        anchorId,
        links,
        reveal
      })
    }
    ctx.app.post('/api/workspaces/:workspaceId/instructions', async (req, res) => {
      const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
      const a = await ctx.security.actor(req, workspaceId, true)
      if (a.role === 'guest') fail(403, 'forbidden')
      const data = request.pick({ id: true, prompt: true }).strict().parse(req.body)
      return respond(req, res, (emit) => deliver(a, { ...data, projectId: '', blockIds: [] }, emit))
    })
    ctx.app.post(projectRoot + '/instructions', async (req, res) => {
      const { actor, projectId } = await access(ctx, req)
      if (actor.role === 'guest') fail(403, 'forbidden')
      const input = request.parse(req.body)
      if (input.projectId !== projectId) fail(400, 'wrong_project')
      // Open issues and conversations are independent from the attached cards.
      // Open pages and reports are cards already, so the client includes them once.
      if (
        input.blockIds.length &&
        (input.subject?.kind === 'document' || input.subject?.kind === 'report')
      )
        fail(400, 'conflicting_subject')
      if (input.delegation && (input.subject || input.blockIds.length)) fail(400, 'conflicting_subject')
      return respond(req, res, (emit) => deliver(actor, input, emit))
    })
    ctx.app.post(projectRoot + '/companion', async (req, res) => {
      const { actor, projectId } = await access(ctx, req)
      if (actor.role === 'guest') fail(403, 'forbidden')
      const { action, id, ...said } = z
        .union([
          z.strictObject({ action: z.enum(['warm', 'stop', 'news']), id: Id.optional() }),
          request.omit({ projectId: true, delegation: true }).extend({ action: z.literal('say') })
        ])
        .parse(req.body)
      const sid = conversationKey(actor, projectId)
      if (action === 'say') {
        // For whoever watches: the answer comes there, so the line need not stay open. A phone may
        // sleep meanwhile, and may ask again when it does not know whether it was heard.
        if (!companion || !id || !('prompt' in said)) fail(409, 'no_companion')
        if (!(await answered(ctx, actor, projectId, id)))
          void deliver(actor, { ...said, id, projectId } as Input).catch(() => {})
        return { ok: true }
      }
      if (action === 'news') {
        if (!companion || !id) fail(400, 'invalid_action')
        // Aibo speaks up where the person is.
        const away = !viaPhone(req.raw) && phone?.present() && !(await phone.hooks.atPc())
        if (away || companion.busy(sid)) fail(409, 'conversation_busy')
        // News is told once, so nothing may turn this request away after it was fetched.
        if (cache.has(turnId(sid, id))) fail(409, 'idempotency_conflict')
        const { off, text: prompt } = await companion.news(actor, projectId, sid)
        if (off) fail(409, 'companion_unavailable')
        if (!prompt) fail(404, 'no_news')
        return respond(req, res, (emit) =>
          deliver(actor, { id, projectId, prompt, blockIds: [], news: true }, emit)
        )
      }
      if (action === 'stop') return { ok: !!companion?.interrupt(sid) }
      return { ok: !!(await companion?.warm(actor, projectId, sid).catch(() => false)) }
    })
    ctx.app.get('/api/workspaces/:workspaceId/assistant/asks', async (req, res) => {
      const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
      res.header('cache-control', 'no-store')
      const { user } = await ctx.security.actor(req, workspaceId)
      return looking.asking(user.id, workspaceId)
    })
    // How the page looks that Aibo has in hand.
    ctx.app.get(projectRoot + '/companion/sight', async (req, res) => {
      const { actor, projectId } = await access(ctx, req)
      if (actor.role === 'guest') fail(403, 'forbidden')
      const { width, last } = z
        .object({
          width: z.coerce.number().int().min(160).max(1600).default(640),
          last: z.string().max(80).optional()
        })
        .parse(req.query)
      const seen = await companion?.sight(conversationKey(actor, projectId), width)
      res.header('cache-control', 'no-store')
      const name = seen && createHash('sha256').update(seen.image).digest('base64url')
      // A phone on the road need not load what it shows already.
      if (!seen || name === last) return res.code(204).send()
      res.header('x-aibo-sight', name)
      if (seen.at) res.header('x-aibo-hand', seen.at.x + ',' + seen.at.y)
      return res.type('image/jpeg').send(seen.image)
    })
    // The person does something on it themself, on the picture they have of it on their phone.
    ctx.app.post(projectRoot + '/companion/hand', async (req, res) => {
      const { actor, projectId } = await access(ctx, req)
      if (!(await operator(ctx.db, actor))) fail(403, 'operator_only')
      const step = Touch.parse(req.body)
      res.header('cache-control', 'no-store')
      const done = companion?.touch(conversationKey(actor, projectId), step)
      if (!done) fail(409, 'nothing_in_hand')
      try {
        return (await done) ?? {}
      } catch (error) {
        if (!(error instanceof PcError)) throw error
        fail(409, error.message === 'closed' ? 'nothing_in_hand' : error.message)
      }
    })
    // What Aibo is doing in this project, for every device the person looks from.
    ctx.app.get(projectRoot + '/companion/watch', async (req, res) => {
      const { actor, projectId } = await access(ctx, req)
      if (actor.role === 'guest') fail(403, 'forbidden')
      const stream = new PassThrough()
      const write = (text: string) => {
        if (!stream.destroyed && !stream.writableEnded) stream.write(text)
      }
      const show = (frame: Seen) => write(JSON.stringify(frame) + '\n')
      const leaving = [
        looking.watch(conversationKey(actor, projectId), actor.deviceId, show),
        looking.onAsks(actor.user.id, () => show({ type: 'changed', at: 'asks' })),
        workSessions(ctx)?.onChange(() => show({ type: 'changed', at: 'sessions' }))
      ]
      // An empty line shows both ends that the other one is still there.
      const pulse = setInterval(() => {
        write('\n')
        void activeSession(ctx, actor, projectId).catch(() => stream.end())
      }, 15000)
      const over = () => {
        closing.delete(over)
        clearInterval(pulse)
        for (const leave of leaving) leave?.()
        stream.end()
      }
      req.raw.once('close', over)
      stream.once('close', over)
      closing.add(over)
      write('\n')
      return res
        .type('application/x-ndjson')
        .header('cache-control', 'no-store')
        .header('x-accel-buffering', 'no')
        .send(stream)
    })
    ctx.hooks.canvas = async (a, event) => {
      const p = event.projectId
      await membership(ctx.db, a, a.workspaceId, event.type !== 'canvas:selection_changed', p)
      a = await inArea(ctx, a, p, event.areaId)
      if (event.type === 'canvas:selection_changed') {
        // The selection stays local to the device. Client summaries never become trusted context.
        if (event.blockIds.length) await select(ctx, a, p, event.blockIds)
        return
      }
      if (event.type === 'canvas:promote_artifact') {
        const [card] = await select(ctx, a, p, [event.blockId])
        if (card?.cardType !== 'artifact') fail(400, 'artifact_required')
        if (!ctx.hooks.promote) fail(503, 'apps_unavailable')
        await ctx.hooks.promote(a, p, card.id)
        await notify(ctx, a, p, {
          text: tr('Added to the apps. You can run it and change its settings there.')
        })
        return
      }
      await dispatch(
        a,
        request.parse({
          id: randomUUID(),
          projectId: p,
          blockIds: event.blockIds,
          prompt: event.prompt?.trim() || tr('Sum up the chosen material.')
        })
      )
    }
    ctx.hooks.delegate = async (a, p, _hint, sourceId) => {
      await membership(ctx.db, a, a.workspaceId, true, p || undefined)
      const source = await message(ctx.db, a, sourceId)
      if (source.authorId !== a.user.id || source.authorType !== 'user') fail(403, 'invalid_mention')
      await ctx.security.guard(a, {
        tier: 1,
        action: 'channel.reply',
        projectId: p || undefined,
        label: tr('Aibo replies in the thread')
      })
      const answer = await mentionAnswer(ctx, a, p, source, model)
      const posted = await replyToMention(ctx, a, source, p, answer)
      // The channel has already received its message. Workspace-only recaps
      // have no project for a spotlight, session or project transcript.
      if (!p) return
      await ctx.security.publish(
        { ...audience(a), channelId: source.channelId },
        {
          type: 'aibo:spotlight',
          projectId: p,
          tabId: 'channels',
          channelId: source.channelId,
          blockId: posted.id,
          durationMs: spotlightDuration
        }
      )
      await ctx.hooks.transcript?.(a, source.id, {
        role: 'tool',
        text: tr('Reply in the channel thread'),
        projectId: p,
        sourceId
      })
    }
  }
}
export const installAssistant = assistant()
