import type { BoardCard, SessionAnchor } from '@aibo/protocol'
import { sessionFollowUp } from '../../../../packages/adapters/src/session-followup.ts'
import { sql } from '../../db/connect.ts'
import { localDay } from '../apps/clock.ts'
import type { Actor, Context } from '../contract.ts'
import { board, visibleCard } from '../desk/board.ts'
import { anchor, createAnchor } from '../desk/tabs.ts'
import { projectIssues, type Answer } from './grounding.ts'
import { resumeIssue } from './actions.ts'
import { selectedMaterials } from './materials.ts'
import { modelMayRead, projectRules, scrub, type Inference } from './model.ts'
import { contentForModel, localReview, report } from './reports.ts'

type Task =
  { kind: 'start'; goal: string } | { kind: 'status' | 'resume'; day?: string; instruction: string }

const negative =
  /(?:하지\s*마|하지\s*않|말고|필요\s*없|예시|방법|어떻게|명령어|금지|취소|[“"‘「].*?[”"’」]\s*(?:라|이|을|를)?고)/u
export function sessionIntent(input: string): Task | undefined {
  const text = input.trim().replace(/^(?:아이보|아마데우스|크리스)(?:야|아)?[,\s]+/u, '')
  if (negative.test(text)) return
  const goal = (
    text.match(/^(?:세션(?:\s*시작)?|작업\s*시작)\s*[:：]\s*([\s\S]+)/u)?.[1] ??
    text.match(
      /^([^:\n]{1,170}?)(?:\s+작업)?(?:을|를)?\s+(?:시작해|맡아서\s*진행해)\s*(?:줘|주세요|줄래)[.!?]?$/u
    )?.[1] ??
    text.match(
      /^([^:\n]{0,150}?(?:작업|검토|교정|분석|비교|조사|기획|정리|작성))(?:을|를)?\s*맡아\s*(?:줘|주세요|줄래)[.!?]?$/u
    )?.[1]
  )?.trim()
  if (goal) return { kind: 'start', goal: scrub(goal) }
  const follow = sessionFollowUp(input)
  if (!follow) return
  const { kind, instruction, value } = follow
  let day: string | undefined
  if (/어제|오늘/u.test(value)) {
    const today = localDay(new Date())
    day = value.includes('어제')
      ? new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10)
      : today
  }
  return { kind, day, instruction }
}

function linked(c: BoardCard) {
  if (c.cardType === 'anchor') return c.id
  if (
    c.personal &&
    c.cardType === 'artifact' &&
    c.payload.artifactType === 'document' &&
    typeof c.payload.workSessionId === 'string'
  )
    return c.payload.workSessionId
}

function about(entry: SessionAnchor, result?: BoardCard, warning?: string): Answer {
  const summary =
    warning ??
    (typeof result?.payload.summary === 'string'
      ? scrub(result.payload.summary).slice(0, 125)
      : undefined)
  const status = {
    active: '아직 저장한 결과가 없어요.',
    waiting_approval: '승인을 기다리고 있어요.',
    waiting_2fa: '추가 인증을 기다리고 있어요.',
    completed: '마친 작업이에요.',
    archived: '보관한 작업이에요.'
  }
  const update = entry.status === 'active' && result ? '' : status[entry.status]
  return {
    text: [
      '“' + scrub(entry.title).slice(0, 48) + '”',
      update,
      result ? summary || '마지막 결과를 확인할 수 있어요.' : ''
    ]
      .filter(Boolean)
      .join(' '),
    anchorId: entry.id,
    target: { tabId: 'board', blockId: entry.id },
    ...(result
      ? {
          links: [
            {
              kind: 'report' as const,
              projectId: entry.projectId,
              id: result.id,
              label: scrub(String(result.payload.title || '검토 결과')).slice(0, 100)
            }
          ]
        }
      : {})
  }
}

// An anchor is scoped to an owner and a work area. Reports are personal but
// live on the shared project board, so a report must never resurrect an
// archived/trashed anchor or one belonging to another work area.
async function recent(
  ctx: Context,
  a: Actor,
  p: string,
  chosen?: string,
  day?: string,
  reportId?: string
) {
  const all = await board(ctx, a, p)
  const sessions = new Set(
    all.filter((c) => c.cardType === 'anchor' && c.payload.status !== 'archived').map((c) => c.id)
  )
  const dates = day
    ? new Set(
        (
          await ctx.db.rows<{
            id: string
            created_at: string
          }>(sql`SELECT b.id,b.created_at FROM board_cards b
    WHERE b.project_id=${p} AND b.removed_at IS NULL AND (b.card_type='anchor' OR b.card_type='artifact') AND ${visibleCard(a)}`)
        )
          .filter((c) => localDay(new Date(c.created_at)) === day)
          .map((c) => c.id)
      )
    : undefined
  for (let i = all.length - 1; i >= 0; --i) {
    const c = all[i]
    if (reportId && c.id !== reportId) continue
    const id = linked(c)
    if (!id || !sessions.has(id) || (chosen && id !== chosen) || (dates && !dates.has(c.id))) continue
    const entry = await anchor(ctx.db, a, p, id)
    if (entry.status === 'archived') continue
    const result = all
      .slice(0, i + 1)
      .reverse()
      .find((c) => c.cardType === 'artifact' && linked(c) === id && (!dates || dates.has(c.id)))
    return { entry, result, all }
  }
}

export async function runSession(
  ctx: Context,
  a: Actor,
  p: string,
  turn: string,
  task: Task,
  cards: BoardCard[],
  excerpts: boolean,
  model: Inference,
  read?: (a: Actor, p: string, prompt: string) => Promise<Answer | undefined>
): Promise<Answer> {
  let entry: SessionAnchor
  let changed = false
  if (task.kind === 'start') {
    await ctx.security.guard(a, {
      tier: 1,
      action: 'anchor.create',
      projectId: p,
      label: '보드에서 작업 시작'
    })
    entry = await createAnchor(
      ctx,
      a,
      p,
      { title: task.goal.replace(/\s+/gu, ' ').slice(0, 64), goalPrompt: task.goal },
      turn
    )
  } else {
    const explicit = new Set(cards.map(linked).filter((v): v is string => !!v))
    if (explicit.size > 1) return { text: '이어갈 세션을 하나만 골라 주세요.' }
    if (
      !explicit.size &&
      cards.some((c) => c.cardType === 'artifact' && c.payload.artifactType === 'document')
    )
      return { text: '이 보고서와 연결된 세션이 없어요. 이 자료로 새 검토를 시작할 수 있어요.' }
    const reports = cards.filter((c) => c.cardType === 'artifact' && linked(c))
    if (task.kind === 'resume' && reports.length > 1)
      return { text: '이어서 검토할 보고서를 하나만 골라 주세요.' }
    const found = await recent(
      ctx,
      a,
      p,
      [...explicit][0],
      task.day,
      task.kind === 'resume' ? reports[0]?.id : undefined
    )
    if (!found)
      return {
        text:
          '이 작업공간에서 ' +
          (task.day ? task.day + '에 시작하거나 결과를 남긴 ' : '이어갈 ') +
          '세션을 찾지 못했어요.'
      }
    entry = found.entry
    const result = found.result
    const reading = task.kind === 'status' || entry.status !== 'active'
    cards = cards.filter((c) => !linked(c))
    // The owner may have seen the anchor before an interrupted or rejected save.
    // Resume from its stable source id, never from a human-readable title.
    if (!result && !reading && !cards.length) {
      const source = found.all.find((c) => c.id === entry.id)?.payload.reviewIssueId
      if (typeof source === 'string') return resumeIssue(ctx, a, p, turn, entry, source)
    }
    if (result && Array.isArray(result.payload.sources) && (reading || !cards.length)) {
      const primary = result.payload.sources[0]
      if (!reading && primary?.kind === 'issue' && typeof primary.id === 'string')
        return resumeIssue(ctx, a, p, turn, entry, primary.id)
      const available = new Map(found.all.map((c) => [c.id, c]))
      const selected: BoardCard[] = []
      for (const source of result.payload.sources) {
        if (!source || typeof source !== 'object' || source.kind === 'issue') continue
        const card = available.get(source.id)
        if (!card || card.cardType === 'anchor')
          return {
            anchorId: entry.id,
            text: '이전에 검토한 원본을 모두 찾을 수 없어요. 이어갈 자료를 다시 선택해 주세요.'
          }
        changed ||= card.revision !== source.revision
        selected.push(card)
      }
      if (reading)
        return about(
          entry,
          result,
          changed ? '검토 뒤 원본이 바뀌었어요. 이전 결과를 다시 확인할 수 있어요.' : undefined
        )
      cards = await selectedMaterials(ctx, a, p, selected)
      excerpts = cards.some((c, i) => c !== selected[i] || !!c.personal)
    } else if (reading) return about(entry, result)
  }
  const base = { anchorId: entry.id, target: { tabId: 'board', blockId: entry.id } }
  if (entry.status !== 'active') return about(entry)
  if (!cards.length) {
    const answer =
      (await read?.(a, p, entry.goalPrompt)) ?? (await projectIssues(ctx, p, entry.goalPrompt))
    if (answer) return { ...base, ...answer }
    return {
      ...base,
      text:
        '“' +
        entry.title +
        '” 세션을 ' +
        (task.kind === 'start' ? '열었어요.' : '찾았어요.') +
        ' 검토할 자료를 선택하거나 파일을 건네주세요.'
    }
  }
  if (cards.length > 24) return { ...base, text: '한 번에 검토할 자료를 24개까지 선택해 주세요.' }
  if (
    cards.some((c) => c.cardType === 'anchor' || ['thread', 'drive'].includes(String(c.payload.refType)))
  )
    return {
      ...base,
      text: '이 세션에는 대화와 드라이브 원문을 가져오지 않았어요. 검토할 문서나 메모를 선택해 주세요.'
    }
  const goal = scrub(entry.goalPrompt)
  const prompt = task.kind === 'start' ? goal : goal + '\n' + task.instruction
  const result = modelMayRead(cards, excerpts)
    ? (
        await model(a, {
          prompt,
          references: cards.map(contentForModel),
          purpose: 'report',
          context: await projectRules(ctx, a, p),
          history: [],
          fallback: ''
        })
      )?.trim()
    : undefined
  if (
    result &&
    result.length < 175 &&
    /(?:[?？]$|알려\s*주세요|확인할 수 없|보내\s*주세요|필요해요|검색하지 못)/u.test(result)
  )
    return { ...base, text: scrub(result) }
  const body = result || localReview(cards, goal)
  if (!body) return { ...base, text: '읽을 수 있는 본문이 없어요. 검토할 원문을 보내 주세요.' }
  const output = await report(
    ctx,
    a,
    p,
    turn,
    goal,
    body,
    cards,
    result ? 'model' : 'selection',
    [],
    entry.id
  )
  return {
    ...output,
    anchorId: entry.id,
    text: (changed ? '바뀐 원본을 다시 확인했어요. ' : '') + output.text
  }
}
