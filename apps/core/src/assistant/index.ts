import { installReadAccess } from './read-access.ts'
import { createHash, randomUUID } from 'node:crypto'
import { PassThrough } from 'node:stream'
import { z } from 'zod'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { Id, type AssistantLink, AssistantSubject, InstructionResult } from '@aibo/protocol'
import { language, tr } from '@aibo/words'
import { fail, type Actor, type Context, type Module } from '../contract.ts'
import { access, projectRoot, audience, inArea } from '../desk/access.ts'
import { board } from '../desk/board.ts'
import { activeSession, digest, membership } from '../security/identity.ts'
import { activeCharacter } from '../agents/aibo.ts'
import { connection } from '../agents/connection.ts'
import { embedded, operator } from '../desktop/host.ts'
import { PcError } from '../desktop/pc.ts'
import { viaPhone } from '../desktop/door.ts'
import { phoneAccess } from '../desktop/phone.ts'
import { workSessions } from '../desktop/work-sessions.ts'
import { scrub } from '../secrets.ts'
import type { Answer } from './answer.ts'
import { answered, earlierAnswer, earlierTurns, installConversation, saveTurn } from './conversation.ts'
import { feedback, conversationKey, respond, seat, type Emit } from './progress.ts'
import { onlookers, type Seen } from './onlookers.ts'
import { conversationTurns, type TurnControl } from './turns.ts'
import { installAsks } from './asks.ts'
import { installSpeaking, speaking } from './speaking.ts'
import { installPreviews } from './page-preview.ts'
import { Touch } from './hands.ts'
import { live } from './live.ts'
import { loadSkills } from './skills.ts'
import { installMakings } from './makings.ts'
import { heardOut, speech } from './speech.ts'
import { handedOver } from './subject.ts'
import { installMentions } from './mentions.ts'
import { noModel } from './why.ts'
import type { OpenTerminal } from './terminal.ts'
import { installScheduled } from './scheduled.ts'
import { sessionNews } from './session-tools.ts'
import type { News, Said, ToTell } from './turn.ts'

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
  delegation: z.strictObject({ kind: z.enum(['issue', 'thread']), id: Id }).optional(),
  /** The part of the canvas they have in front of them, so that something new finds its place there. */
  inView: z
    .strictObject({
      x: z.number(),
      y: z.number(),
      width: z.number().positive(),
      height: z.number().positive()
    })
    .optional()
})
type Input = z.infer<typeof request> & {
  /** The app speaks to Aibo about something it looks after. Nobody asked anything. */
  news?: News
}
async function select(ctx: Context, a: Actor, p: string, ids: string[]) {
  const cards = await board(ctx, a, p)
  const entries = new Map(cards.map((c) => [c.id, c]))
  return ids.length ? [...new Set(ids)].map((id) => entries.get(id) ?? fail(404, 'unknown_card')) : cards
}
async function notify(ctx: Context, a: Actor, p: string, answer: Answer, requestId?: string) {
  const { text, links } = answer
  // The words reach every place where the person has this conversation open. Only the
  // place they were asked at follows Aibo around.
  const device = { ...audience(a), deviceId: a.deviceId }
  const everywhere = seat(a) === a.deviceId ? device : audience(a)
  await ctx.security.publish(everywhere, {
    type: 'aibo:reply',
    requestId,
    links,
    projectId: p,
    ...(a.areaId ? { areaId: a.areaId } : {}),
    text
  })
}
const signalled = (error: unknown) => (error as Error | undefined)?.name === 'AbortError'
function prune<K, V>(map: Map<K, V>, max: number) {
  while (map.size > max) map.delete(map.keys().next().value!)
}
type Options = {
  terminal?: OpenTerminal
  /** How long a question in a channel waits, in milliseconds. */
  patience?: number
}
export function assistant({ terminal, patience }: Options = {}): Module {
  return async (ctx) => {
    const readSession = installReadAccess(ctx, () => void companion?.withdrawn())
    const playback = feedback(ctx)
    const history = new Map<string, Said[]>()
    const last = new Map<string, { link: AssistantLink; at: number }>()
    const cache = new Map<
      string,
      { sid: string; hash: string; work?: Promise<Answer>; expires: number }
    >()
    const turns = conversationTurns()
    const { ask, said } = installAsks(ctx)
    const looking = onlookers()
    installSpeaking(ctx)
    installPreviews(ctx)
    // The agent itself is Aibo: on a PC the one its owner chose, on a server the model that is set
    // for it.
    const companion = connection() ? live(ctx, await loadSkills(undefined, !embedded())) : undefined
    const closing = new Set<() => void>()
    ctx.app.addHook('preClose', async () => {
      for (const over of closing) over()
      turns.close()
    })
    installConversation(ctx, (actor, project) => {
      const sid = conversationKey(actor, project)
      turns.clear(sid)
      makings?.clear(sid)
      companion?.clear(sid)
      playback.clear(sid)
      for (const v of cache.values()) if (v.sid === sid) v.work = undefined
      history.delete(sid)
      last.delete(sid)
    })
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
              frame.type === 'answered' ||
              frame.type === 'undo'
            )
              emit(frame)
          }
        : undefined
      const { projectId: p, prompt: text, blockIds } = data
      const sid = conversationKey(a, p)
      const topic = (history.get(sid) ?? []).slice()
      const previous = control.overlapping ? undefined : last.get(sid)
      const prior = previous && Date.now() - previous.at < 900000 ? previous : undefined
      await activeSession(ctx, a, p)
      if (blockIds.length) await select(ctx, a, p, blockIds)
      let resolved: Answer
      let restricted = false
      // What the app answers in Aibo's place is heard and seen beside Aibo too, and doesn't only stand
      // in the earlier talk.
      const tell = async (words: () => string) => {
        const { language: voice } = await speaking(ctx, a)
        playback.tell(sid, voice, words, foregroundStream)
        return words()
      }
      const { news } = data
      const own = news?.aloud
        ? undefined
        : await companion?.run(a, p, {
            id: sessionId,
            text,
            news: data.news,
            handed: !!data.delegation,
            terminal,
            // The agent itself looks into what is handed to it, and says what it found.
            subject: data.delegation ? await handedOver(ctx.db, a, data.delegation) : data.subject,
            blockIds,
            last: prior?.link,
            scope: sid,
            history: topic,
            signal,
            stopped: control.stopped,
            emit: foregroundStream,
            feedback: playback,
            ask,
            reading,
            recall: () => earlierTurns(ctx, a, p),
            asked: () => looking.asking(a.user.id, a.workspaceId),
            makings: makings?.in(sid, data.id, data.inView)
          })
      // A permission that was withdrawn while it was at work takes the answer with it.
      const kept = own && (await reading.valid()) ? own : undefined
      if (kept) {
        resolved = kept.answer
        // On a server what rests on something private is for the one who asked, and not for its files.
        restricted = !!data.news?.secret || !!kept.secret
      } else if (own) {
        companion!.clear(sid)
        restricted = true
        const text = await tell(() =>
          tr('What I may read was changed while I was at work, so I left the answer out.')
        )
        resolved = { text }
      } else if (news?.plain) {
        resolved = news.plain
        restricted = !!news.secret
        const { language: voice } = await speaking(ctx, a)
        const { words, spoken, shown } = news.aloud ?? {}
        if (words && spoken === voice && shown === language()) {
          let heard = 0
          const say = speech(voice, language(), (line) => {
            if (heard <= heardOut) playback.speak(sid, line, foregroundStream)
            heard += line.text.length
          })
          say.push(words)
          say.flush()
        } else playback.speak(sid, resolved, foregroundStream, voice !== language())
        if (news.awaited) foregroundStream?.(news.awaited)
        news.told?.()
      } else if (news) fail(409, 'companion_unavailable')
      else {
        resolved = noModel()
        await tell(() => noModel().text)
      }
      const link = kept?.link
      signal.throwIfAborted()
      await activeSession(ctx, a, p)
      if (control.current() && link) {
        last.set(sid, { link, at: Date.now() })
        prune(last, 200)
      }
      makings?.said(sid, ...(news ? [] : ['User: ' + text]), 'You: ' + resolved.text)
      if (!restricted && control.current()) {
        topic.push(...(data.news ? [] : [{ role: 'user' as const, content: scrub(text) }]), {
          role: 'assistant',
          content: scrub(resolved.text).slice(0, 8000)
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
            restricted,
            trail: kept?.trail ?? news?.trail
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
    async function write(a: Actor, to: string, tag: string, body: string) {
      if (!phone?.on) return
      const row = await activeCharacter(ctx, a).catch(() => undefined)
      await phone.notify(a.user.id, { title: row?.name ?? tr('Aibo'), body, tag, to })
    }
    const scheduled = installScheduled(ctx, { companion, readSession, playback, letter: write })
    const carry =
      (a: Actor, to: string, emit: Emit): Emit =>
      (frame) => {
        emit(frame)
        if ((frame.type !== 'ask' && frame.type !== 'read-access') || !phone?.on) return
        const { id } = frame
        // Whoever reads the lock screen learns no names of what is private.
        const words =
          frame.type === 'ask'
            ? [frame.title, frame.detail].filter(Boolean).join('\n')
            : tr('Show it to {model}?', { model: frame.provider.split(' · ')[0] })
        // Whoever is there answers within a moment.
        setTimeout(() => {
          if (looking.waits(id)) void write(a, to, 'ask-' + id, words)
        }, 2500).unref()
      }
    installMentions(ctx, {
      companion,
      readSession,
      ask,
      looking,
      playback,
      letter: write,
      carry,
      patience
    })
    const makings =
      companion &&
      installMakings(ctx, {
        companion,
        readSession,
        ask,
        said,
        looking,
        playback,
        carry,
        letter: write,
        latest(sid, link) {
          last.set(sid, { link, at: Date.now() })
          prune(last, 200)
        }
      })
    const turnId = (sid: string, id: string) => 'turn-' + digest(sid + '\\n' + id)
    async function dispatch(a: Actor, d: Input, foreground = false, emit?: Emit) {
      const sid = conversationKey(a, d.projectId)
      const id = turnId(sid, d.id)
      const { inView, ...same } = d
      const hash = digest(JSON.stringify(same))
      const existing = cache.get(id)
      if (existing && existing.expires > Date.now()) {
        if (!existing.work || existing.hash !== hash) fail(409, 'idempotency_conflict')
        return existing.work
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
        answer(a, d, id, foreground, control, shown ? carry(a, 'aibo/' + d.projectId, shown.emit) : emit)
      )
      void work.then(
        (result) => {
          shown?.end(result)
          // What the app itself brought up has a notification of its own, and an answer that never
          // began is part of the next one.
          if (shown && !d.news && /[\p{L}\p{N}]/u.test(result.text))
            void write(a, 'aibo/' + d.projectId, 'turn-' + sid, result.text)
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
      const { text, links } = await dispatch(a, d, true, emit)
      return InstructionResult.parse({ id: d.id, text, links })
    }
    /** Tells what the app has to tell: what a session says, or what came of something that was set
     * for a time. */
    async function bring(req: FastifyRequest, res: FastifyReply, a: Actor, p: string, id: string) {
      const sid = conversationKey(a, p)
      // Aibo speaks up where the person is.
      const away = !viaPhone(req.raw) && phone?.present() && !(await phone.hooks.atPc())
      if (away || companion?.busy(sid)) fail(409, 'conversation_busy')
      // News is told once, so nothing may turn this request away after it was fetched.
      if (cache.has(turnId(sid, id))) fail(409, 'idempotency_conflict')
      const made = makings?.news(sid)
      const able = made ? true : await companion?.ready(a, p, sid)
      const news: ToTell | undefined =
        made ?? (able ? await sessionNews(ctx, a, p) : undefined) ?? (await scheduled.news(a))
      if (!news) fail(able ? 404 : 409, able ? 'no_news' : 'companion_unavailable')
      const { text, over, ...about } = news
      let heard = false
      const told = () => (heard = true)
      return respond(req, res, (emit) =>
        deliver(a, { id, projectId: p, prompt: text, blockIds: [], news: { ...about, told } }, emit)
          // What the person hears twice is better than what they never hear.
          .finally(() => over(heard).catch(() => {}))
      )
    }
    ctx.app.post('/api/workspaces/:workspaceId/companion', async (req, res) => {
      const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
      const a = await ctx.security.actor(req, workspaceId, true)
      const { id } = z.strictObject({ action: z.literal('news'), id: Id }).parse(req.body)
      return bring(req, res, a, '', id)
    })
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
        if (!id) fail(400, 'invalid_action')
        return bring(req, res, actor, projectId, id)
      }
      if (action === 'stop') {
        makings?.stop(sid, id)
        if (id) return { ok: true }
        turns.stop(sid)
        return { ok: !!companion?.interrupt(sid) }
      }
      return { ok: !!(await companion?.warm(actor, projectId, sid).catch(() => false)) }
    })
    ctx.app.get('/api/workspaces/:workspaceId/assistant/asks', async (req, res) => {
      const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
      res.header('cache-control', 'no-store')
      const { user } = await ctx.security.actor(req, workspaceId)
      return looking.asking(user.id, workspaceId)
    })
    ctx.app.get('/api/workspaces/:workspaceId/assistant/makings', async (req, res) => {
      const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
      res.header('cache-control', 'no-store')
      return makings?.untold(await ctx.security.actor(req, workspaceId)) ?? []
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
      const sid = conversationKey(actor, projectId)
      const leaving = [
        looking.watch(sid, actor.deviceId, show),
        looking.onAsks(actor.user.id, () => show({ type: 'changed', at: 'asks' })),
        workSessions(ctx)?.onChange(() => show({ type: 'changed', at: 'sessions' }))
      ]
      for (const frame of makings?.frames(sid, actor.deviceId) ?? []) show(frame)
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
  }
}
export const installAssistant = assistant()
