import type { BoardCard } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import { checkDefinition, resolveCheck } from '../apps/checks.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { lockProject } from '../desk/access.ts'
import { announceCard, insertCard } from '../desk/board.ts'
import { membership } from '../security/identity.ts'
import type { Answer } from './grounding.ts'
import { issueAgenda } from './issue-agenda.ts'
import type { Arguments } from './toolkit.ts'
import { checkMaterials, checkRevisions } from './materials.ts'
import { modelMayRead, scrub, type Inference } from './model.ts'

const blank = (value: unknown) => (typeof value === 'string' ? value : '')
type Output = {
  title: string
  summary: string
  artifactType: 'document' | 'subtitle' | 'tool'
} & Record<string, unknown>

function tool({ title, metric, cron }: Arguments<'artifact'>): Output | Answer {
  if (!metric)
    return {
      text: '지금 계산할 수 있는 값은 프로젝트의 이슈 완료율, 마감 현황, 등록된 지출 내역이에요. 어떤 값을 언제 확인할까요?'
    }
  // A parseable cron can still fall outside the schedules allowed for promotion.
  const invalid = {
    text: '확인할 주기를 알려 주세요. 분이나 시간 간격 또는 매일·평일·요일과 시각을 함께 적을 수 있어요.'
  }
  if (!cron) return invalid
  let manifest
  try {
    manifest = checkDefinition(metric, title, cron).manifest
  } catch {
    return invalid
  }
  if (!resolveCheck(manifest)) return invalid
  return {
    title,
    manifest,
    artifactType: 'tool',
    summary: manifest.mcpTools.map((x) => x.description).join(' · ')
  }
}

/** Only the host builds a manifest. Synthesis receives scrubbed data without
 * conversation history and its output is always stored as inert text. */
export async function produce(
  ctx: Context,
  actor: Actor,
  projectId: string,
  sessionId: string,
  spec: Arguments<'artifact'>,
  cards: BoardCard[],
  model: Inference,
  excerpts: boolean,
  readAccess?: import('./read-access.ts').ReadSession
): Promise<Answer> {
  const { title, kind, source } = spec
  if (
    scrub(title) !== title ||
    cards.some(
      (c) => c.cardType === 'anchor' || c.payload.refType === 'drive' || c.payload.refType === 'thread'
    )
  )
    return {
      text: '개인 문서나 대화, 인증 정보를 공동 보드에 복사하지 않았어요. 공유할 수 있는 내용만 따로 보내 주세요.'
    }
  const personal = cards.some((c) => c.personal) || excerpts
  let payload: Output
  if (kind === 'tool') {
    const result = tool(spec)
    if (!('artifactType' in result)) return result
    payload = result
  } else {
    const subtitle = kind === 'subtitle'
    let body = spec.body
    if (!body) {
      const refs: string[] = []
      if (source === 'issues') {
        const { rows, total } = await issueAgenda(ctx, actor, projectId, { state: 'open' })
        if (!rows.length) refs.push('이 프로젝트에 남은 이슈가 없어요.')
        if (total > rows.length) refs.push('미완료 이슈 ' + total + '건 중 첫 ' + rows.length + '건')
        for (const row of rows)
          refs.push(
            row.key +
              ' · ' +
              row.title +
              ' — ' +
              row.state +
              (row.dueDate ? ' (' + row.dueDate + ')' : '')
          )
      } else {
        for (const { payload } of cards) {
          const ref = [blank(payload.title), blank(payload.text) || blank(payload.summary)]
            .filter(Boolean)
            .join('\n')
          if (ref) refs.push(ref)
        }
      }
      if (refs.length && (await modelMayRead(cards, excerpts, readAccess))) {
        await checkMaterials(ctx, actor, projectId, cards)
        body =
          (await model(actor, {
            prompt: (subtitle ? 'SRT 자막' : '문서') + ' · ' + title,
            purpose: 'artifact',
            references: refs.slice(0, 24).map((r) => scrub(r).slice(0, 1200)),
            fallback: '',
            history: [],
            context: ''
          })) ?? ''
      }
      if (!body) body = subtitle ? refs.join('\n\n') : refs.map((r) => '## ' + r).join('\n\n')
    }
    if (!body.trim())
      return {
        text: '정리할 내용을 보내거나 보드에서 자료를 먼저 골라 주세요.'
      }
    const text = scrub(body).slice(0, 64000)
    if (
      subtitle &&
      !/^(?:\d{2,}:)?\d\d:\d\d[,.]\d{3}[ \t]+-->[ \t]+(?:\d{2,}:)?\d\d:\d\d[,.]\d{3}/m.test(text)
    )
      return { text: '자막에 쓸 시작과 종료 시각이 필요해요. SRT나 VTT 본문을 같이 보내 주세요.' }
    payload = { title, text, summary: text.trim().slice(0, 360), artifactType: kind }
  }
  await checkMaterials(ctx, actor, projectId, cards)
  const id = await saveArtifact(ctx, actor, projectId, sessionId, payload, personal, (tx) =>
    checkRevisions(tx, actor, projectId, cards)
  )
  const tail =
    kind === 'tool' && !personal ? ' 내용을 확인하고 전역 앱으로 승격하면 예약 실행이 시작돼요.' : ''
  return {
    text: '“' + title + '”을 ' + (personal ? '나만 보는 ' : '') + '보드에 저장했어요.' + tail,
    links: [
      {
        kind: kind === 'document' ? 'report' : 'board',
        id,
        projectId,
        label: title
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
