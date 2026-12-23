import type { BoardCard, SessionAnchor } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { localDay } from '../apps/clock.ts'
import type { Actor, Context } from '../contract.ts'
import { board, visibleCard } from '../desk/board.ts'
import { anchor, createAnchor } from '../desk/tabs.ts'
import type { Answer } from './grounding.ts'
import { runDelegation } from './delegation.ts'
import { selectedMaterials, checkMaterials } from './materials.ts'
import { modelMayRead, projectRules, scrub, type Inference } from './model.ts'
import { contentForModel, localReview, report } from './reports.ts'

type Task =
  | { kind: 'start'; goal: string; title?: string }
  | { kind: 'status' | 'resume'; day?: string; instruction: string }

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
    active: tr('No result is saved yet.'),
    waiting_approval: tr('Waiting for a yes.'),
    waiting_2fa: tr('Waiting for another sign-in step.'),
    completed: tr('This work is finished.'),
    archived: tr('This work is archived.')
  }
  const update = entry.status === 'active' && result ? '' : status[entry.status]
  return {
    text: [
      '“' + scrub(entry.title).slice(0, 48) + '”',
      update,
      result ? summary || tr('You can see the last result.') : ''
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
              label: scrub(String(result.payload.title || tr('Review'))).slice(0, 100)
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
  readAccess?: import('./read-access.ts').ReadSession
): Promise<Answer> {
  let entry: SessionAnchor
  let changed = false
  if (task.kind === 'start') {
    await ctx.security.guard(a, {
      tier: 1,
      action: 'anchor.create',
      projectId: p,
      label: tr('Start work on the board')
    })
    entry = await createAnchor(
      ctx,
      a,
      p,
      { title: (task.title || task.goal).replace(/\s+/gu, ' ').slice(0, 64), goalPrompt: task.goal },
      turn
    )
  } else {
    const explicit = new Set(cards.map(linked).filter((v): v is string => !!v))
    if (explicit.size > 1) return { text: tr('Choose just one session to go on with.') }
    if (
      !explicit.size &&
      cards.some((c) => c.cardType === 'artifact' && c.payload.artifactType === 'document')
    )
      return { text: tr('No session belongs to this report. You can start a new review with it.') }
    const reports = cards.filter((c) => c.cardType === 'artifact' && linked(c))
    if (task.kind === 'resume' && reports.length > 1)
      return { text: tr('Choose just one report to go on reviewing.') }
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
        text: tr('Found no session in this work area{note}.', {
          note: task.day
            ? tr(' that started or left a result on {day}', { day: task.day }) + ' '
            : tr(' to go on with') + ' '
        })
      }
    entry = found.entry
    const result = found.result
    const reading = task.kind === 'status' || entry.status !== 'active'
    cards = cards.filter((c) => !linked(c))
    if (
      task.kind === 'resume' &&
      task.instruction.trim() &&
      entry.status === 'completed' &&
      !cards.length
    ) {
      const saved = found.all.find((c) => c.id === entry.id)?.payload
      const ref = saved?.reviewIssueId ?? saved?.reviewThreadId
      if (typeof ref === 'string')
        return runDelegation(
          ctx,
          a,
          p,
          turn,
          {
            kind: saved?.reviewIssueId ? 'issue' : 'thread',
            id: ref,
            instruction: task.instruction
          },
          model,
          entry.id,
          readAccess
        )
    }
    // The owner may have seen the anchor before an interrupted or rejected save.
    // Resume from its stable source id, never from a human-readable title.
    if (!result && !reading && !cards.length) {
      const source = found.all.find((c) => c.id === entry.id)?.payload.reviewIssueId
      if (typeof source === 'string')
        return runDelegation(
          ctx,
          a,
          p,
          turn,
          { kind: 'issue', id: source, instruction: task.instruction },
          model,
          turn,
          readAccess
        )
    }
    if (result && Array.isArray(result.payload.sources) && (reading || !cards.length)) {
      const primary = result.payload.sources[0]
      if (!reading && primary?.kind === 'issue' && typeof primary.id === 'string')
        return runDelegation(
          ctx,
          a,
          p,
          turn,
          { kind: 'issue', id: primary.id, instruction: task.instruction },
          model,
          turn,
          readAccess
        )
      const available = new Map(found.all.map((c) => [c.id, c]))
      const selected: BoardCard[] = []
      for (const source of result.payload.sources) {
        if (!source || typeof source !== 'object' || source.kind === 'issue') continue
        const card = available.get(source.id)
        if (!card || card.cardType === 'anchor')
          return {
            anchorId: entry.id,
            text: tr(
              'Not all originals of the earlier review can be found. Choose again what to go on with.'
            )
          }
        changed ||= card.revision !== source.revision
        selected.push(card)
      }
      if (reading)
        return about(
          entry,
          result,
          changed
            ? tr('An original changed after the review. You can look at the earlier result again.')
            : undefined
        )
      cards = await selectedMaterials(ctx, a, p, selected)
      excerpts = cards.some((c, i) => (c.cardType === 'material' && c !== selected[i]) || !!c.personal)
    } else if (reading) return about(entry, result)
  }
  const base = { anchorId: entry.id, target: { tabId: 'board', blockId: entry.id } }
  if (entry.status !== 'active') return about(entry)
  if (!cards.length) {
    return {
      ...base,
      text: tr('{note} the session “{title}”. Choose material to review or hand me a file.', {
        title: entry.title,
        note: task.kind === 'start' ? tr('Opened§session') : tr('Found§session')
      })
    }
  }
  if (cards.length > 24) return { ...base, text: tr('Choose up to 24 materials to review at a time.') }
  if (
    cards.some((c) => c.cardType === 'anchor' || ['thread', 'drive'].includes(String(c.payload.refType)))
  )
    return {
      ...base,
      text: tr(
        "Originals of conversations and Drive weren't brought into this session. Choose documents or notes to review."
      )
    }
  const goal = scrub(entry.goalPrompt)
  const prompt = task.kind === 'start' ? goal : goal + '\n' + task.instruction
  const permitted = await modelMayRead(cards, excerpts, readAccess)
  const context = permitted ? await projectRules(ctx, a, p) : ''
  await checkMaterials(ctx, a, p, cards)
  const result = permitted
    ? (
        await model(a, {
          prompt,
          references: cards.map(contentForModel),
          purpose: 'report',
          context,
          history: [],
          fallback: ''
        })
      )?.trim()
    : undefined
  if (permitted) await checkMaterials(ctx, a, p, cards)
  // Only a structured report opens a new result. Clarifications stay in chat.
  if (result && !result.startsWith('# ') && result.length < 175) return { ...base, text: scrub(result) }
  const body = result || localReview(cards)
  if (!body) return { ...base, text: tr('There is no text to read. Send me the original to review.') }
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
    text: (changed ? tr('Looked again at the changed original.') + ' ' : '') + output.text
  }
}
