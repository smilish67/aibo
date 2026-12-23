import type { BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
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
      text: tr(
        'What I can work out now is how many issues of the project are done, how the due dates stand, and the expenses entered. Which should I check, and when?'
      )
    }
  // A parseable cron can still fall outside the schedules allowed for promotion.
  const invalid = {
    text: tr(
      'Tell me how often to check: every so many minutes or hours, or daily, on weekdays or on certain days with a time.'
    )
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
      text: tr(
        "I didn't copy personal documents, conversations or credentials to the shared board. Send only what may be shared."
      )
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
        if (!rows.length) refs.push(tr('No issues are left in this project.'))
        if (total > rows.length)
          refs.push(tr('First {count} of {total} open issues', { total, count: rows.length }))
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
            prompt: (subtitle ? tr('SRT subtitles') : tr('Document')) + ' · ' + title,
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
        text: tr('Send me what to sum up, or choose material on the board first.')
      }
    const text = scrub(body).slice(0, 64000)
    if (
      subtitle &&
      !/^(?:\d{2,}:)?\d\d:\d\d[,.]\d{3}[ \t]+-->[ \t]+(?:\d{2,}:)?\d\d:\d\d[,.]\d{3}/m.test(text)
    )
      return {
        text: tr('Subtitles need start and end times. Please send the SRT or VTT text with them.')
      }
    payload = { title, text, summary: text.trim().slice(0, 360), artifactType: kind }
  }
  await checkMaterials(ctx, actor, projectId, cards)
  const id = await saveArtifact(ctx, actor, projectId, sessionId, payload, personal, (tx) =>
    checkRevisions(tx, actor, projectId, cards)
  )
  const tail =
    kind === 'tool' && !personal
      ? ' ' + tr('Check it and make it an app to start the scheduled runs.')
      : ''
  return {
    text: tr('Saved “{title}” to the board{note}.{tail}', {
      title,
      note: personal ? tr(' that only you see') + ' ' : '',
      tail
    }),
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
    label: personal ? tr('Save a result only you see') : tr('Save the result to the project'),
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
