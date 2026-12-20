import type { BoardCard } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import { checkDefinition, type Metric } from '../apps/checks.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { lockProject } from '../desk/access.ts'
import { announceCard, insertCard } from '../desk/board.ts'
import { membership } from '../security/identity.ts'
import { projectIssues, type Answer } from './grounding.ts'
import { modelMayRead, scrub, type Inference } from './model.ts'

const requested =
  /(?:만들어|만들기|생성해|제작해|저장해|정리해|작성해|올려|남겨|붙여|뽑아|구성해)\s*(?:줘|주세요|줄래|둬|봐|줘요)?[.!?]?\s*$/u
const noAction =
  /(?:하지\s*마|하지\s*않|않아도|말고|필요\s*없|금지|예시|방법|가정|가능한지|명령어|만들지|어떻게|취소)/u
const quote = /[“"'‘「]([^“”"'‘’「」\n]{1,160})[”"'’」]/u
const blank = (value: unknown) => (typeof value === 'string' ? value : '')
type Output = {
  title: string
  summary: string
  artifactType: 'document' | 'subtitle' | 'tool'
} & Record<string, unknown>

function interval(s: string) {
  const minute = /(?<![.\d-])(\d{1,3})\s*분\s*(?:마다|간격)/.exec(s)
  const hour = /(?<![.\d-])(\d{1,3})\s*시간\s*(?:마다|간격)/.exec(s)
  const daily =
    /(매일|평일|주중|매주\s*[월화수목금토일](?:요일)?)\s*(오전|오후|아침|저녁)?\s*(\d{1,2})\s*(?:시\s*(?:(\d{1,2})분)?|:(\d{2}))/.exec(
      s
    )
  if (minute) {
    const n = Number(minute[1])
    if (n > 0 && 60 % n === 0)
      return n === 60 ? '0 * * * *' : n === 1 ? '* * * * *' : '*/' + n + ' * * * *'
    return
  }
  if (hour) {
    const n = Number(hour[1])
    if (n > 0 && 24 % n === 0)
      return n === 24 ? '0 0 * * *' : n === 1 ? '0 * * * *' : '0 */' + n + ' * * *'
    return
  }
  if (daily) {
    const [, day, period, h, m, mmm] = daily
    let hr = Number(h)
    const min = Number(m ?? mmm ?? 0)
    if (hr > 23 || min > 59 || (period && (hr > 12 || hr < 1))) return
    if (period) hr = (hr % 12) + (/오후|저녁/.test(period) ? 12 : 0)
    const dow = day.startsWith('매주')
      ? String('일월화수목금토'.indexOf(day.replace(/매주\s*/, '')[0]))
      : day === '매일'
        ? '*'
        : '1-5'
    return min + ' ' + hr + ' * * ' + dow
  }
  if (/매시간/.test(s)) return '0 * * * *'
  if (/매분/.test(s)) return '* * * * *'
}

function tool(s: string): Output | Answer {
  const metric: Metric | undefined = /(?:지출|비용|과금|예산)/.test(s)
    ? 'spend'
    : /(?:이슈|할 일|티켓|작업|프로젝트)/.test(s)
      ? /기한|마감/.test(s)
        ? 'deadline'
        : 'progress'
      : undefined
  if (!metric)
    return {
      text: '지금 계산할 수 있는 값은 프로젝트의 이슈 완료율, 마감 현황, 등록된 지출 내역이에요. 어떤 값을 언제 확인할까요?'
    }
  const schedule = interval(s.replace(quote, ''))
  if (!schedule)
    return {
      text: '확인할 주기를 알려 주세요. 분이나 시간 간격 또는 매일·평일·요일과 시각을 함께 적을 수 있어요.'
    }
  const title =
    quote.exec(s)?.[1]?.trim() ||
    s
      .split(/(?:도구|자동화|앱)/)[0]
      ?.replace(/(?:을|를|하는|해 주는|해주는|하는 용도의)\s*$/, '')
      .trim()
      .slice(0, 160)
  if (!title) return { text: '어떤 항목을 확인할지 알려 주세요.' }
  const { manifest } = checkDefinition(metric, title, schedule)
  return {
    title,
    manifest,
    artifactType: 'tool',
    summary: manifest.mcpTools.map((x) => x.description).join(' · ')
  }
}

/** Save results only from an explicit, foreground request. Model responses
 * are inert text. Neither private references nor history are copied into
 * the shared project. Retry IDs are the same across HTTP and WS delivery. */
export async function produce(
  ctx: Context,
  actor: Actor,
  projectId: string,
  sessionId: string,
  prompt: string,
  cards: BoardCard[],
  model: Inference,
  excerpts: boolean
): Promise<Answer | undefined> {
  const [first, ...lines] = prompt.split('\n')
  const input = first.trim()
  if (!requested.test(input) || noAction.test(input)) return
  if (/정리해/.test(input) && !/(?:보드|저장|정리본|결과물|초안|보고서|요약본)/.test(input)) return
  const automation =
    /(?:도구|자동화|앱)(?:을|를|으로|로)?\s*(?:["“‘][^"”’]{1,150}["”’](?:으로|로)\s*)?(?:보드에\s*)?(?:만들|생성|제작|구성)/.test(
      input
    )
  const subtitle = /자막|\b(?:srt|vtt)\b/i.test(input)
  if (
    !automation &&
    !subtitle &&
    !/(?:문서|보고서|회의록|요약본|초안|아티팩트|산출물|마크다운)/.test(input)
  )
    return
  if (
    scrub(input) !== input ||
    cards.some((c) => c.payload.refType === 'drive' || c.payload.refType === 'thread')
  )
    return {
      text: '개인 문서나 대화, 인증 정보를 공동 보드에 복사하지 않았어요. 공유할 수 있는 내용만 따로 보내 주세요.'
    }
  let payload: Output
  if (automation) {
    const result = tool(input)
    if (!('artifactType' in result)) return result
    payload = result
  } else {
    const kind = subtitle ? 'subtitle' : 'document'
    const refs = cards
      .map((c) =>
        [blank(c.payload.title), blank(c.payload.text) || blank(c.payload.summary)]
          .filter(Boolean)
          .join('\n')
      )
      .filter(Boolean)
    const explicit = lines.join('\n')
    let body = /^\x60{3}[^\n]*\n([\s\S]*)\n\x60{3}$/.exec(explicit)?.[1] ?? explicit
    if (!body && !refs.length && /이슈|티켓|할\s*일/.test(input)) {
      const issues = await projectIssues(ctx, projectId, input)
      if (issues) refs.push(issues.text)
    }
    if (!body && modelMayRead(cards, excerpts)) {
      body =
        (await model(actor, {
          prompt: input,
          purpose: 'artifact',
          references: refs.slice(0, 24).map((r) => scrub(r).slice(0, 1200)),
          fallback: '',
          history: [],
          context: ''
        })) ?? ''
    }
    if (!body && refs.length)
      body = subtitle ? refs.join('\n\n') : refs.map((r) => '## ' + r).join('\n\n')
    if (!body.trim())
      return {
        text: '정리할 내용을 보내거나 보드에서 자료를 먼저 골라 주세요. 대화 모델을 연결하면 새 원고도 쓸 수 있어요.'
      }
    if (subtitle && !/\d\d:\d\d(?:[:.]\d\d)?[,.]\d{3}\s*-->/.test(body))
      return { text: '자막에 쓸 시작과 종료 시각이 필요해요. SRT나 VTT 본문을 같이 보내 주세요.' }
    const title =
      quote.exec(input)?.[1]?.trim() ||
      blank(cards[0]?.payload.title).slice(0, 150) + (subtitle ? ' 자막' : ' 정리 문서')
    const text = scrub(body).slice(0, 64000)
    payload = { title: title.trim(), text, summary: text.trim().slice(0, 360), artifactType: kind }
  }
  const id = await saveArtifact(
    ctx,
    actor,
    projectId,
    sessionId,
    payload,
    cards.some((c) => c.personal) || excerpts
  )
  const tail =
    payload.artifactType === 'tool' ? ' 내용을 확인하고 전역 앱으로 승격하면 예약 실행이 시작돼요.' : ''
  return {
    text: '“' + payload.title + '”을 보드에 저장했어요.' + tail,
    links: [
      {
        kind: payload.artifactType === 'document' ? 'report' : 'board',
        id,
        projectId,
        label: payload.title
      }
    ],
    target: { tabId: 'board', blockId: id }
  }
}

export async function saveArtifact(
  ctx: Context,
  actor: Actor,
  projectId: string,
  sessionId: string,
  payload: Output,
  personal = false,
  beforeInsert?: (tx: Query) => Promise<void>
) {
  await ctx.security.guard(actor, {
    tier: 1,
    action: 'board.add',
    label: personal ? '나만 보는 결과 저장' : '작업 결과를 프로젝트에 저장',
    projectId
  })
  const id = 'out-' + sessionId
  const card = await ctx.db.transaction(async (tx) => {
    await lockProject(tx, projectId)
    await membership(tx, actor, actor.workspaceId, true, projectId)
    const prior = await tx.one(
      sql`SELECT id,created_by,card_type,removed_at,personal FROM board_cards WHERE project_id=${projectId} AND id=${id}`
    )
    if (prior) {
      if (
        prior.created_by !== actor.user.id ||
        prior.card_type !== 'artifact' ||
        prior.removed_at ||
        !!prior.personal !== personal
      )
        fail(409, 'idempotency_conflict')
      return
    }
    await beforeInsert?.(tx)
    return insertCard(tx, actor, projectId, { id, cardType: 'artifact', payload, personal })
  })
  if (card) await announceCard(ctx, actor, card)

  return id
}
