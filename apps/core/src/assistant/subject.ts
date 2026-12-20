import type { AssistantSubject, AssistantLink, BoardCard, Channel } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import { type Actor, type Context, fail } from '../contract.ts'
import { board } from '../desk/board.ts'
import { getChannel, visible, announce } from '../work/common.ts'
import { checkGrant, writableChannel } from '../work/buzz.ts'
import { issue, changed } from '../work/issues.ts'
import { message, promoteMessage } from '../work/messages.ts'
import { sessionIntent } from './sessions.ts'
import { actOnIssue, issueLink } from './actions.ts'
import { findReport, presentation, report } from './reports.ts'
import { scrub } from './model.ts'
import type { Answer } from './grounding.ts'

type RoomRef = Extract<AssistantSubject, { joinedAt: string | null }>
type Resolution = { answer: Answer } | { card: BoardCard }
const normalize = (s: string) => s.trim().replace(/^(?:아이보|아마데우스|크리스)(?:야|아)?[,\s]+/u, '')
const point =
  /^(?:(?:지금|현재)\s*)?(?:(?:열려\s*있는|열어\s*둔|보고\s*있는|선택한)\s*)?(?:(?:이\s*)?(이슈|티켓|스레드|대화방|대화|채널|방|문서|페이지|자료|메시지|보고서|결과|논의|내용|캔버스)|이거|이걸|이건|여기)(?:을|를|은|는|의|에서|에|도|좀|가지고)?\s*/u
const query =
  /상태|마감|담당|우선순위|요약|설명|정리|보여|열어|찾아|짚어|어디|어때|확인|알려|내용|검토|보고서|더\s*자세히|무슨|뭐|누구|언제|몇|질문|답변|답글|현황|남았|결론|근거|비교|조사|분석|요점|핵심|짧게/u
const promote =
  /^(?:을|를)?\s*(?:이슈|티켓)(?:로|으로|을|를)?\s*(?:만들어|등록|승격|바꿔|전환|추가)(?:해)?\s*(?:줘|주세요|봐|줄래)?[.!?~]*$/u
const clip = (body: string, n: number) => {
  const clean = Array.from(scrub(body).replace(/\s+/gu, ' ').trim())
  return clean.slice(0, n).join('') + (clean.length > n ? '…' : '')
}
async function roomFor(db: Query, a: Actor, p: string, ref: RoomRef, roomId: string, lock = false) {
  const c = await getChannel(db, a, roomId, lock)
  if (c.projectId && c.projectId !== p) fail(404, 'channel_not_found')
  if ((c.kind === 'public') !== (ref.joinedAt === null)) fail(403, 'membership_changed')
  await checkGrant(db, a, c, ref.joinedAt ?? undefined)
  return c
}
async function fromThread(
  ctx: Context,
  a: Actor,
  p: string,
  ref: RoomRef,
  room: Channel
): Promise<Answer> {
  await ctx.security.guard(a, {
    tier: 1,
    action: 'issue.create',
    projectId: p,
    label: '대화에서 이슈 만들기'
  })
  const { row, created } = await ctx.db.transaction(async (tx) => {
    const c = await roomFor(tx, a, p, ref, room.id, true)
    await writableChannel(tx, c.id)
    const m = await message(tx, a, ref.id, c.id)
    return { row: await promoteMessage(tx, a, c, m, p), created: !m.linkedIssue }
  })
  if (created) {
    await announce(ctx, a, { type: 'channel:changed', channelId: room.id, messageId: ref.id })
    await changed(ctx, a, row)
  }
  return {
    text:
      row.issueKey +
      (created ? ' 이슈로 연결했어요.' : ' 이슈에 이미 연결돼 있어요.') +
      (room.kind === 'public' ? '' : ' 비공개 대화 내용은 옮기지 않았어요.'),
    links: [issueLink(row), { kind: 'thread', id: ref.id, label: '원래 대화' }],
    reveal: true
  }
}

// Only a reference validated as this actor can be followed. Free text from
// channels never enters reports, assistant history or a model prompt.
async function discussion(
  ctx: Context,
  a: Actor,
  p: string,
  ref: RoomRef,
  rest: string
): Promise<Answer> {
  const thread = ref.kind === 'thread' ? await message(ctx.db, a, ref.id) : undefined
  const c = await roomFor(ctx.db, a, p, ref, thread?.channelId ?? ref.id)
  if (promote.test(rest))
    return thread
      ? fromThread(ctx, a, p, ref, c)
      : {
          text: '이슈로 옮길 메시지의 스레드를 열어 주세요. 거기서 바로 연결할게요.',
          links: [{ kind: 'channel', id: c.id, label: '채널로 돌아가기' }]
        }
  const root = thread?.parentMessageId ?? thread?.id
  const rows = await ctx.db.rows<{
    id: string
    root: string
    linked: string | null
    question: number
    files: number
  }>(sql`
    SELECT m.id, COALESCE(m.parent_message_id,m.id) AS root, m.linked_issue_id AS linked,
      CASE WHEN m.content_md LIKE '%?%' OR m.content_md LIKE '%？%' THEN 1 ELSE 0 END AS question,
      (SELECT CAST(COUNT(*) AS INTEGER) FROM attachments t WHERE t.message_id=m.id) AS files
    FROM messages m JOIN channels c ON c.id=m.channel_id
    WHERE ${visible(a)} AND c.id=${c.id} AND m.deleted_at IS NULL
      ${root ? sql`AND (m.id=${root} OR m.parent_message_id=${root})` : sql.empty()}
      AND (m.parent_message_id IS NULL OR EXISTS (SELECT 1 FROM messages r WHERE r.id=m.parent_message_id AND r.deleted_at IS NULL))
    ORDER BY m.created_at DESC,m.id DESC LIMIT 101`)
  const latest = rows.slice(0, 100)
  const links: AssistantLink[] = []
  const ids = new Set(latest.map((m) => m.linked).filter((v): v is string => !!v))
  for (const id of Array.from(ids).slice(0, 5)) {
    const found = await ctx.db.one<{ key: string }>(
      sql`SELECT issue_key AS key FROM active_issues WHERE id=${id} AND project_id=${p}`
    )
    if (found) links.push({ kind: 'issue', id, label: found.key })
  }
  const questions = latest.filter((m) => !!m.question)
  const files = latest.reduce((sum, m) => sum + Number(m.files), 0)
  const locations = new Set(questions.map((m) => m.root))
  let index = 0
  for (const id of [...locations].slice(0, 3))
    links.push({
      kind: 'thread',
      id,
      label: locations.size === 1 ? '질문이 있는 대화' : '질문이 있는 대화 ' + ++index
    })
  if (!links.length)
    links.push(
      root
        ? { kind: 'thread', id: root, label: '원래 대화' }
        : { kind: 'channel', id: c.id, label: '채널 보기' }
    )
  return {
    text: !latest.length
      ? '아직 메시지가 없어요.'
      : (rows.length > 100 ? '최근 ' : '') +
        '메시지 ' +
        latest.length +
        '개에서 질문 ' +
        questions.length +
        '개와 첨부 ' +
        files +
        '개를 확인했어요.' +
        (ids.size ? ' 연결된 이슈는 ' + ids.size + '건이에요.' : '') +
        (/요약|정리|보고서/u.test(rest) ? ' 대화 본문은 따로 복사하지 않고 원문을 연결했어요.' : ''),
    links
  }
}

export async function resolveSubject(
  ctx: Context,
  a: Actor,
  p: string,
  id: string,
  text: string,
  ref: AssistantSubject
): Promise<Resolution | undefined> {
  const input = normalize(text)
  const follow = ref.kind === 'report' && sessionIntent(text)?.kind
  const inSession = follow === 'resume' || follow === 'status'
  if (!inSession && (input.length > 600 || /[\r\n]/u.test(input))) return
  const start = point.exec(input)
  const rest = start ? input.slice(start[0].length).trim() : input
  const noun = start?.[1]
  const isQuestion = query.test(input)
  if (!inSession && ref.kind === 'report' && isQuestion) {
    const found = await findReport(
      ctx,
      a,
      p,
      input,
      { kind: 'report', id: ref.id, projectId: p, label: '보고서' },
      true
    )
    if (found) return { answer: found }
  }
  if (!start && !inSession) return
  if (ref.kind === 'issue') {
    if (noun && !/^(이슈|티켓|내용)$/u.test(noun)) return
    const row = await issue(ctx.db, a, ref.id)
    if (row.projectId !== p) fail(404, 'unknown_issue')
    const action = await actOnIssue(
      ctx,
      a,
      p,
      id,
      row,
      row.issueKey + ' ' + rest.replace(/^상태(?:를)?\s*/u, '').replace(/^완료해/, '완료 처리해')
    )
    if (action) return { answer: action }
    if (!isQuestion) return
    const state = await ctx.db.one<{ name: string }>(
      sql`SELECT name FROM issue_states WHERE id=${row.stateId} AND project_id=${p}`
    )
    const comments = await ctx.db.rows<{ body: string }>(
      sql`SELECT body_md AS body FROM issue_comments WHERE issue_id=${row.id} ORDER BY created_at DESC,id DESC LIMIT 5`
    )
    const intro =
      row.issueKey +
      ' · ' +
      (state?.name || '상태 미정') +
      (row.dueDate ? ' · ' + row.dueDate + ' 마감' : '') +
      ' · ' +
      clip(row.title, 100)
    const link = issueLink(row)
    if (presentation(input) === 'report') {
      const body = [
        '# ' + clip(row.title, 100),
        intro,
        '## 요청 사항',
        clip(row.descriptionMd || row.title, 2000),
        '## 최근 의견',
        comments.map((m) => '- ' + clip(m.body, 500)).join('\n') || '등록된 의견이 없어요.'
      ].join('\n\n')
      return { answer: await report(ctx, a, p, id, text, body, [], 'project', [link]) }
    }
    const excerpt = comments[0]
      ? '\n최근 의견 · ' + clip(comments[0].body, 140)
      : row.descriptionMd
        ? '\n' + clip(row.descriptionMd, 140)
        : ''
    return { answer: { text: intro + excerpt, links: [link] } }
  }
  if (ref.kind === 'thread' || ref.kind === 'channel') {
    if (noun && !/^(스레드|대화방|대화|채널|방|메시지|논의|내용)$/u.test(noun)) return
    if (!promote.test(rest) && !isQuestion) return
    return { answer: await discussion(ctx, a, p, ref, rest) }
  }
  if (noun && !/^(문서|캔버스|페이지|보고서|결과|자료|내용)$/u.test(noun)) return
  if (!inSession && !isQuestion && !/다듬|고쳐|바꿔|번역|수정|읽어|풀어|짚어/u.test(rest)) return
  const card = (await board(ctx, a, p)).find((c) => c.id === ref.id)
  if (
    !card ||
    (ref.kind === 'document'
      ? card.payload.documentId !== ref.id
      : card.cardType !== 'artifact' || card.payload.artifactType !== 'document')
  )
    fail(404, 'unknown_card')
  return { card }
}
