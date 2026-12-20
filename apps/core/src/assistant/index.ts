import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  Id,
  spotlightDuration,
  type BoardCard,
  type AssistantLink,
  AssistantSubject,
  InstructionResult
} from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context, type Module } from '../contract.ts'
import { access, projectRoot, audience, lockProject, inArea } from '../desk/access.ts'
import { announceCard, board, insertCard } from '../desk/board.ts'
import { sessionIntent, runSession } from './sessions.ts'
import { digest, membership } from '../security/identity.ts'
import { embedded } from '../desktop/host.ts'
import { message, replyToMention } from '../work/messages.ts'
import { mentionAnswer } from './mentions.ts'
import { inference, modelMayRead, projectRules, scrub, type Inference, type Dialogue } from './model.ts'
import { summary, projectIssues, quoted, type Answer } from './grounding.ts'
import { personal } from './personal.ts'
import {
  findReport,
  StaleReview,
  presentation,
  substantial,
  localReport,
  localReview,
  report,
  contentForModel
} from './reports.ts'
import { command } from './commands.ts'
import { resolveSubject } from './subject.ts'
import { workAction, isIssueReview } from './actions.ts'
import { browse, browserRequest } from '../browser/index.ts'
import { selectedMaterials } from './materials.ts'
import { produce } from './artifacts.ts'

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
  subject: AssistantSubject.optional()
})
type Input = z.infer<typeof request>
export type AssistantTools = {
  read?: (a: Actor, p: string, prompt: string) => Promise<Answer | undefined>
}
const scope = (a: Actor, p: string) =>
  digest(JSON.stringify([a.workspaceId, a.user.id, p, ...(a.areaId ? [a.areaId] : [])]))
const memoStart = /^(?:메모|보드(?:에)?\s*(?:추가|저장|메모)|노트)\s*[:：]\s*([\s\S]+)/u
const memoEnd =
  /^([\s\S]{1,4096}?)(?:을|를)?\s*(?:보드에\s*(?:저장|남겨|추가)|메모해)\s*(?:해)?\s*(?:줘|주세요|둬)?[.!?]?$/u
function memo(s: string) {
  const value = (
    memoStart.exec(s)?.[1] ??
    memoEnd.exec(s)?.[1] ??
    (/^https?:\/\/[^\s]+$/.test(s) ? s : undefined)
  )?.trim()
  if (!value) return
  const link = z
    .url({ protocol: /^https?$/ })
    .max(4096)
    .safeParse(value)
  if (link.success) {
    const u = new URL(link.data)
    if (u.username || u.password) fail(400, 'private_link')
    return { title: u.hostname, url: u.href }
  }
  return { title: value.split('\n')[0].slice(0, 80), text: value }
}
async function writeMemo(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  payload: Record<string, unknown>
) {
  await ctx.security.guard(a, { tier: 1, action: 'board.add', projectId: p, label: '보드에 자료 추가' })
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
    text: '보드에 “' + payload.title + '” 자료를 남겼어요.',
    links: [
      { kind: 'board' as const, id, projectId: p, label: String(payload.title || '메모').slice(0, 240) }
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
  await ctx.security.publish(audience(a), {
    type: 'aibo:reply',
    requestId,
    links: answer.links,
    projectId: p,
    ...(a.areaId ? { areaId: a.areaId } : {}),
    text,
    anchorId
  })
  if (target)
    await ctx.security.publish(audience(a), {
      type: 'aibo:spotlight',
      ...(requestId ? { requestId } : {}),
      areaId: a.areaId ?? 'main',
      projectId: p,
      ...target,
      durationMs: spotlightDuration
    })
}
function prune<K, V>(map: Map<K, V>, max: number) {
  while (map.size > max) map.delete(map.keys().next().value!)
}
export function assistant(tools: AssistantTools = {}, engine?: Inference): Module {
  return async (ctx) => {
    const model = engine ?? inference(ctx)
    const history = new Map<string, Dialogue['history']>()
    const last = new Map<string, { link: AssistantLink; at: number }>()
    const cache = new Map<string, { hash: string; work: Promise<Answer>; expires: number }>()
    const pending = new Map<string, Promise<unknown>>()
    async function answer(
      a: Actor,
      data: Input,
      sessionId: string,
      foreground: boolean
    ): Promise<Answer> {
      const { projectId: p, prompt: text, blockIds } = data
      const sid = scope(a, p) + '/' + a.deviceId,
        topic = history.get(sid) ?? []
      let cards: BoardCard[] = []
      let excerpts = false
      let rememberDialogue = false
      let privateReply = false
      let spokenContext: string | undefined
      const record = async (role: 'user' | 'assistant' | 'tool', body: string) =>
        p && ctx.hooks.transcript?.(a, sessionId, { role, text: scrub(body), projectId: p })
      const web = browserRequest(text)
      await record('user', web ? '브라우저에서 웹 주소 확인 요청' : text)
      async function resolve(): Promise<Answer> {
        // Explicit navigation never becomes a material prompt or model input.
        // This also protects a URL when the client still has a previous selection.
        if (web) {
          if (!p) return { text: '웹 탭을 열 프로젝트를 먼저 열어 주세요.' }
          await record('tool', '허용된 브라우저 주소와 세션 확인')
          return browse(ctx, a, p, sessionId, web)
        }
        // A concrete issue key names the target of the review. An older
        // selection from another view must not substitute a different task.
        if (p && isIssueReview(text)) {
          const action = await workAction(ctx, a, p, sessionId, text)
          if (action) {
            privateReply = true
            await record('tool', '지정한 이슈 검토')
            return action
          }
        }
        const context =
          p && data.subject && !blockIds.length
            ? await resolveSubject(ctx, a, p, sessionId, text, data.subject)
            : undefined
        if (context && 'answer' in context) {
          await record('tool', '함께 보는 항목을 확인')
          return context.answer
        }
        const prior = last.get(sid)
        const nearby = prior && Date.now() - prior.at < 900000 ? prior.link : undefined
        if (!context && p) {
          const found = await findReport(ctx, a, p, text, nearby)
          if (found) return found
        }
        const native =
          !context &&
          (await command(
            ctx,
            a,
            p || undefined,
            sessionId,
            text,
            (project, value) =>
              writeMemo(ctx, a, project, sessionId, { title: value.slice(0, 80), text: value }),
            nearby
          ))
        if (native) {
          await record('tool', '아이보에서 확인한 결과')
          return native
        }
        if (!p) {
          const result = await model(a, {
            prompt: text,
            references: [],
            fallback: '',
            context: '',
            history: topic
          })
          rememberDialogue = !!result
          return {
            text:
              result ||
              '아이보에서 프로젝트나 채널을 만들 수 있어요. 대화 모델은 아이보 설정에서 연결할 수 있어요.'
          }
        }
        if (context) {
          cards = [context.card]
          excerpts = !!context.card.personal
        } else if (blockIds.length) {
          const originals = await select(ctx, a, p, blockIds)
          cards = await selectedMaterials(ctx, a, p, originals)
          // Personal results can contain excerpts from local attachments even when
          // the user is selecting a report a second time.
          excerpts = cards.some((card, i) => card !== originals[i] || !!card.personal)
        }
        const note = memo(text)
        if (note && !context && !blockIds.length) return writeMemo(ctx, a, p, sessionId, note)
        const task = sessionIntent(text)
        if (task) {
          // A resumed turn can read private material that was never in this request.
          // Keep the recap out of subsequent model history and memory indexing.
          privateReply = true
          const result = await runSession(ctx, a, p, sessionId, task, cards, excerpts, model, tools.read)
          if (result.anchorId)
            await record('tool', result.links?.[0]?.kind === 'report' ? '세션 결과 확인' : '세션 확인')
          return result
        }
        const form = presentation(text)
        const structured = form === 'report'
        const output =
          form === 'speech' ||
          (structured && !text.includes('\n') && !/(?:저장|올려|붙여|아티팩트|도구|앱|자막)/u.test(text))
            ? undefined
            : await produce(ctx, a, p, sessionId, text, cards, model, excerpts)
        if (output) {
          if (output.target) await record('tool', '작업 결과를 보드에 저장')
          return output
        }
        if (!cards.length) {
          const action = await workAction(ctx, a, p, sessionId, text)
          if (action) {
            await record(
              'tool',
              action.anchorId
                ? '세션에서 후속 작업 검토'
                : text.startsWith('스레드 위임:')
                  ? '스레드 검토'
                  : '이슈 작업 확인'
            )
            return action
          }
          // A new turn can still locate a previously discussed item by
          // name, without carrying private selections across messages.
          const title = /^(.+?)\s+자료(?:를)?\s*찾아\s*(?:줘|주세요|줄래)[?.!]?$/u.exec(text)?.[1].trim()
          if (title) {
            privateReply = true
            const matches = (await select(ctx, a, p, [])).filter((c) => c.payload.title === title)
            if (!matches.length) return { text: '이 프로젝트에서 그 제목의 자료를 찾지 못했어요.' }
            const result = quoted(matches, text)
            if (matches.length === 1) return result
            return {
              text: '같은 제목의 자료가 여러 개 있어요. 열어 볼 자료를 골라 주세요.',
              links: result.links
            }
          }
          const personalReply = await personal(ctx, a, p, text)
          if (personalReply) {
            privateReply = true
            await record('tool', '개인 Google 자료 조회 요청')
            return personalReply
          }
          const read = await tools.read?.(a, p, text)
          if (read) return read
          const issue = await projectIssues(ctx, p, text)
          if (issue) {
            if (form !== 'speech' && issue.links?.length && (structured || issue.links.length >= 4)) {
              const rows = issue.text.split('\n')
              const lines = rows.map((s) => s.replace(/\|/gu, '\\|'))
              return report(
                ctx,
                a,
                p,
                sessionId,
                text,
                '# 이슈 현황\n\n' +
                  rows.length +
                  '건의 이슈를 확인했어요.\n\n' +
                  lines.map((l) => '- ' + l).join('\n'),
                [],
                'project',
                issue.links
              )
            }
            return issue
          }
          if (
            /(?:내|이|전체)?\s*보드|카드|자료\s*목록/.test(text) ||
            (structured && /(?:자료|메모|문서|노트|비교표)/u.test(text))
          ) {
            const all = await select(ctx, a, p, [])
            const matches = all.filter(
              (c) =>
                typeof c.payload.title === 'string' &&
                c.payload.title.length > 1 &&
                text.includes(c.payload.title)
            )
            const available = all.filter((c) => !c.personal && c.cardType !== 'anchor')
            cards.push(...(matches.length ? matches : structured ? available : all))
            excerpts ||= cards.some((c) => c.personal)
            if (!cards.length) return quoted([], text)
          }
        }
        const fallback = cards.length
          ? quoted(cards, text)
          : {
              text: embedded()
                ? '아이보의 브레인에서 답변을 받지 못했어요. 아이보 설정에서 대화 에이전트와 모델을 확인하고, 선택한 환경의 터미널에서 로그인 상태를 확인해 주세요.'
                : '지금은 보드와 이슈를 직접 조회할 수 있어요. “남은 이슈 알려 줘” 또는 “메모: 회의 준비”처럼 요청해 보세요. 자유 대화에는 서버의 대화 모델 연결이 필요해요.'
            }
        // Only material the requester can read is eligible. Private channels,
        // Drive and character-owned session goals never enter a report adapter.
        if (
          cards.some(
            (c) => ['thread', 'drive'].includes(String(c.payload.refType)) || c.cardType === 'anchor'
          )
        )
          return fallback
        async function local() {
          const extractTasks =
            form !== 'speech' &&
            blockIds.length > 0 &&
            /(?:질문|남은\s*일|해야\s*할\s*일|미완료|할\s*일|TODO|체크리스트)/iu.test(text) &&
            /(?:정리|추려|뽑아|모아|찾아|확인|알려|보여)/u.test(text)
          const body = extractTasks
            ? localReview(cards, text)
            : structured || (form === 'auto' && substantial(fallback.text) && cards.length > 1)
              ? localReport(cards, text)
              : undefined
          return body ? report(ctx, a, p, sessionId, text, body, cards, 'selection') : fallback
        }
        if (!modelMayRead(cards, excerpts)) return local()
        const references = cards
          .slice(0, 24)
          .map((c) => (structured ? contentForModel(c) : summary(c).slice(0, 1200)))
        const rules = await projectRules(ctx, a, p)
        const result = await model(a, {
          prompt: text,
          references,
          fallback: fallback.text,
          ...(structured ? { purpose: 'report' as const } : {}),
          context: rules,
          history: topic
        })
        if (!result) return local()
        rememberDialogue = !excerpts
        const clarification =
          result.trim().length < 175 &&
          /(?:[?？]$|알려\s*주세요|확인할 수 없|보내\s*주세요|필요해요|검색하지 못)/u.test(result.trim())
        if (
          form !== 'speech' &&
          (substantial(result) || (structured && !clarification && result.trim().length > 90))
        ) {
          spokenContext = result
          return report(ctx, a, p, sessionId, text, result, cards, 'model')
        }
        const target = cards.find(
          (c) =>
            typeof c.payload.title === 'string' &&
            c.payload.title.length > 1 &&
            result.includes(c.payload.title)
        )
        return {
          text: result,
          target: target ? { tabId: 'board', blockId: target.id } : fallback.target
        }
      }
      const resolved: Answer = await resolve().catch((error) => {
        if (error instanceof StaleReview)
          return {
            text: '검토 중에 자료나 세션이 바뀌어 결과를 저장하지 않았어요. 현재 자료를 확인해 주세요.'
          }
        throw error
      })
      await membership(ctx.db, a, a.workspaceId, true, p || undefined)
      if (resolved.links?.length === 1 || resolved.links?.[0]?.kind === 'report') {
        last.set(sid, { link: resolved.links[0], at: Date.now() })
        prune(last, 200)
      } else last.delete(sid)
      if (resolved.target)
        await record('tool', '참조 ' + resolved.target.tabId + ' ' + (resolved.target.blockId ?? ''))
      const restricted =
        privateReply ||
        !!resolved.anchorId ||
        excerpts ||
        cards.some((c) => ['thread', 'drive'].includes(String(c.payload.refType)))
      await record('assistant', restricted ? '선택한 자료를 확인하고 답변했습니다.' : resolved.text)
      // Retain only turns already shared with the answer model. A later question
      // must never export terminal output, notes, lookups or delegated work.
      if (rememberDialogue && !restricted) {
        topic.push(
          { role: 'user', content: scrub(text) },
          { role: 'assistant', content: scrub(spokenContext ?? resolved.text).slice(0, 8000) }
        )
        history.set(sid, topic.slice(-10))
        prune(history, 200)
      }
      if (p) await notify(ctx, a, p, resolved, foreground ? data.id : undefined)
      return resolved
    }
    async function dispatch(a: Actor, d: Input, foreground = false) {
      const sid = scope(a, d.projectId)
      const id = 'turn-' + digest(sid + '\\n' + d.id)
      const hash = digest(JSON.stringify(d))
      const existing = cache.get(id)
      if (existing && existing.expires > Date.now()) {
        if (existing.hash !== hash) fail(409, 'idempotency_conflict')
        return existing.work
      }
      const job = async () => answer(a, d, id, foreground)
      const work = (pending.get(sid) ?? Promise.resolve()).then(job, job)
      cache.set(id, { hash, work, expires: Date.now() + 900000 })
      prune(cache, 1000)
      pending.set(sid, work)
      try {
        return await work
      } catch (error) {
        cache.delete(id)
        throw error
      } finally {
        if (pending.get(sid) === work) pending.delete(sid)
      }
    }
    async function deliver(a: Actor, d: Input) {
      const { text, anchorId, links, reveal } = await dispatch(a, d, true)
      return InstructionResult.parse({
        id: d.id,
        text,
        anchorId,
        links,
        reveal
      })
    }
    ctx.app.post('/api/workspaces/:workspaceId/instructions', async (req) => {
      const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
      const a = await ctx.security.actor(req, workspaceId, true)
      if (a.role === 'guest') fail(403, 'forbidden')
      const data = request.pick({ id: true, prompt: true }).strict().parse(req.body)
      return deliver(a, { ...data, projectId: '', blockIds: [] })
    })
    ctx.app.post(projectRoot + '/instructions', async (req) => {
      const { actor, projectId } = await access(ctx, req)
      if (actor.role === 'guest') fail(403, 'forbidden')
      const input = request.parse(req.body)
      if (input.projectId !== projectId) fail(400, 'wrong_project')
      if (input.subject && input.blockIds.length) fail(400, 'conflicting_subject')
      return deliver(actor, input)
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
          text: '전역 앱에 추가했어요. 이제 전역 앱에서 실행과 설정을 관리할 수 있어요.'
        })
        return
      }
      await dispatch(
        a,
        request.parse({
          id: randomUUID(),
          projectId: p,
          blockIds: event.blockIds,
          prompt: event.prompt?.trim() || '선택한 자료를 요약해 줘.'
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
        label: '아이보가 스레드에 답장'
      })
      const answer = await mentionAnswer(ctx, a, p, source)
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
        text: '채널 스레드에 답변',
        projectId: p,
        sourceId
      })
    }
  }
}
export const installAssistant = assistant()
