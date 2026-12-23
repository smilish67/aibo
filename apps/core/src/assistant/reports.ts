import type { AssistantLink, BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { unhidden } from './hidden.ts'
import { sql, type Query } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { saveArtifact } from './artifacts.ts'
import type { Answer } from './grounding.ts'
import { scrub } from './model.ts'
import { checkRevisions, localLines, StaleReview } from './materials.ts'

// The caller decides what may leave Core. The model provides only Markdown,
// never links into the application, permissions, actions, or a storage scope.
export function substantial(text: string) {
  return (
    text.length > 380 ||
    text.trim().split('\n').filter(Boolean).length > 5 ||
    /^\s*(?:#{1,4} |\x60{3}|\|.*\|.*\|)/mu.test(text)
  )
}
const short = (s: string, n: number) => Array.from(s).slice(0, n).join('')
const titleOf = (c: BoardCard) => short(String(c.payload.title || tr('Material')), 100)
const clean = (value: string) =>
  value
    .replace(/!\[[^\]]*\]\([^)]*\)/gu, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, '$1')
    .replace(/[*_~#\x60]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
const plain = (s: string) =>
  s
    .replace(/([\\\x60*_[\]<>|~])/gu, '\\$1')
    .replace(/\s+/gu, ' ')
    .trim()
function nameFrom(body: string) {
  const heading = /^#\s+(.{1,255})$/mu.exec(body)?.[1]
  return short(clean(heading ?? '') || tr('Review'), 86)
}
function brief(body: string) {
  const prose = body
    .split('\n')
    .map((s) => s.trim())
    .find((s) => s && !/^(?:#|>|[-|*+] |\||\x60{3}|\d+[.)] |!\[)/u.test(s) && !s.includes('|'))
  if (!prose) return
  const line = clean(prose).replace(
    /^(?:요약|결론|핵심|summary|conclusion|in short|要約|結論|要点|总结|结论|摘要)\s*[:：-]\s*/iu,
    ''
  )
  const sentence = line.match(/^[^.!?。]{2,118}[.!?。](?:$|\s)/u)?.[0].trim() ?? line
  if (!sentence || sentence.length > 125 || /https?:|^\S+:\s*$|[<>]/iu.test(sentence)) return
  return sentence
}
export function contentForModel(card: BoardCard) {
  return scrub(
    [titleOf(card), card.payload.status, card.payload.summary, card.payload.text, card.payload.url]
      .filter((v, i, all) => typeof v === 'string' && v.trim() && all.indexOf(v) === i)
      .join('\n')
  ).slice(0, 3000)
}
export function localReport(cards: BoardCard[]) {
  const rows = cards.slice(0, 24)
  if (!rows.length) return
  function extract(c: BoardCard) {
    const source =
      typeof c.payload.summary === 'string' && c.payload.attachmentId
        ? c.payload.summary
        : c.payload.text || c.payload.summary || c.payload.url || c.payload.status
    if (typeof source !== 'string' || !source.trim())
      return tr('There was no text, so I only looked at the title.')
    const excerpt = scrub(plain(source))
    return short(excerpt, 480) + (excerpt.length > 480 ? '…' : '')
  }
  const lines = rows.map((c) => '## ' + plain(titleOf(c)) + '\n\n' + extract(c) + '\n')
  return [
    '# ' + tr('Summary of material'),
    '',
    tr('Collected what {count} of them say.', { count: rows.length }),
    '',
    ...lines,
    '',
    tr('> {note}Taken from material saved on the home. No outside sources were looked up.', {
      note:
        cards.length > rows.length
          ? tr('The first {count2} of the {count} chosen.', {
              count: cards.length,
              count2: rows.length
            }) + ' '
          : ''
    })
  ].join('\n')
}

/** Local evidence from the actual text. No generated conclusions when a
 * provider is unavailable or the selected content must stay on this device. */
export function localReview(cards: BoardCard[]) {
  const questions = new Set<string>()
  const tasks = new Set<string>()
  let readable = 0
  for (const c of cards.slice(0, 24)) {
    const text = c.payload.attachmentId ? localLines(c) : c.payload.text || c.payload.summary
    if (typeof text !== 'string' || !text.trim()) continue
    readable++
    for (const line of scrub(text).slice(0, 16000).split(/\r?\n/u)) {
      const s = line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/u, '')
      if (!s || /^\[[xX]\]/u.test(s)) continue
      const todo = s.match(/^(?:\[ \]|(?:할\s*일|TO-?DO|やること|待办)\s*[:：])\s*(.+)$/iu)
      if ((!todo && !/[?？]$/u.test(s)) || (todo && !unhidden(todo[1]).trim())) continue
      const value = plain(short(todo?.[1] ?? s, 220)) + ' · ' + plain(short(scrub(titleOf(c)), 60))
      if (todo && tasks.size < 16) tasks.add(value)
      else if (!todo && questions.size < 16) questions.add(value)
    }
  }
  if (!readable) return
  const extract = localReport(cards)!
  if (!questions.size && !tasks.size) return extract
  const section = (heading: string, lines: Set<string>) =>
    lines.size ? ['## ' + heading, '', ...[...lines].map((line) => '- ' + line), ''] : []
  return [
    tr('# Questions and to-dos'),
    '',
    tr(
      'Found {size} {size/question/questions} and {size2} open {size2/to-do/to-dos} in the part I read.',
      { size: questions.size, size2: tasks.size }
    ),
    '',
    ...section(tr('Questions to settle'), questions),
    ...section(tr('Still to do'), tasks),
    extract.replace(/^# /u, '## ')
  ].join('\n')
}

export { StaleReview }
async function checkBeforeSave(
  tx: Query,
  a: Actor,
  p: string,
  id: string,
  cards: BoardCard[],
  status: 'completed' | 'active'
) {
  const active =
    await tx.one(sql`SELECT s.id FROM session_anchors s JOIN board_cards b ON b.id=s.id AND b.project_id=s.project_id
    WHERE s.id=${id} AND s.project_id=${p} AND s.user_id=${a.user.id} AND s.area_id=${a.areaId ?? 'main'}
    AND s.status=${status} AND b.removed_at IS NULL`)
  if (!active) throw new StaleReview()
  await checkRevisions(tx, a, p, cards)
}

export async function report(
  ctx: Context,
  actor: Actor,
  projectId: string,
  sessionId: string,
  _prompt: string,
  body: string,
  cards: BoardCard[],
  basis: 'model' | 'project' | 'selection',
  extra: AssistantLink[] = [],
  workSessionId?: string,
  verifyEvidence?: (tx: Query) => Promise<void>,
  expectedStatus: 'active' | 'completed' = 'active',
  draft = false
): Promise<Answer> {
  const text = scrub(body).trim().slice(0, 64000)
  const title = scrub(nameFrom(text))
  const summary = brief(text) || tr('Put the details together.')
  const sources = [
    ...cards.map((c) => ({ id: c.id, title: scrub(titleOf(c)), revision: c.revision })),
    ...extra.flatMap((link) =>
      link.kind === 'issue' ? [{ kind: 'issue', id: link.id, title: scrub(link.label) }] : []
    )
  ].slice(0, 24)
  const id = await saveArtifact(
    ctx,
    actor,
    projectId,
    sessionId,
    {
      artifactType: 'document',
      title,
      text,
      summary,
      sources,
      basis,
      ...(draft ? { draft: true } : {}),
      ...(workSessionId ? { workSessionId } : {})
    },
    true,
    workSessionId
      ? async (tx) => {
          await checkBeforeSave(tx, actor, projectId, workSessionId, cards, expectedStatus)
          await verifyEvidence?.(tx)
        }
      : async (tx) => {
          await checkRevisions(tx, actor, projectId, cards)
          await verifyEvidence?.(tx)
        }
  )
  const link: AssistantLink = { kind: 'report', projectId, id, label: title }
  return { text: summary, links: [link, ...extra.slice(0, 6)], target: { tabId: 'board', blockId: id } }
}

export async function findReport(
  ctx: Context,
  actor: Actor,
  p: string,
  input: import('./toolkit.ts').Arguments<'reopen'>,
  ref?: { kind: string; id?: string }
): Promise<Answer> {
  const unavailable = { text: tr("The report isn't on the home. Look in the trash of the library.") }
  const selected = input.target === 'latest' ? undefined : ref?.kind === 'report' ? ref.id : undefined
  if (input.target !== 'latest' && !selected) return unavailable
  if (input.section && input.heading) return { text: tr('Choose just one heading or number.') }
  const rows = await ctx.db.rows<{
    id: string
    payload_json: string
  }>(sql`SELECT id,payload_json FROM board_cards
    WHERE project_id=${p} AND card_type='artifact' AND removed_at IS NULL
    AND (personal=0 OR created_by=${actor.user.id})
    ${selected ? sql`AND id=${selected}` : sql.empty()}
    ORDER BY created_at DESC,id DESC LIMIT 60`)
  const list = rows
    .map((r) => ({ id: r.id, data: JSON.parse(r.payload_json) }))
    .filter((r) => r.data.artifactType === 'document' && typeof r.data.text === 'string')
  const match = input.title ? list.find((v) => v.data.title === input.title) : list[0]
  if (!match) return unavailable
  const headings = [...String(match.data.text).matchAll(/^#{2,4}\s+(.+)$/gmu)].map((m) => clean(m[1]))
  const heading = input.section ? headings[input.section - 1] : headings.find((h) => h === input.heading)
  const label = short(String(match.data.title || tr('Report')), 180)
  const question = !!(input.section || input.heading) && !heading
  return {
    text: heading
      ? tr('This is the part “{short}”.', { short: short(heading, 60) })
      : question
        ? tr("Couldn't find that heading. The contents list shows them all.")
        : tr('You can look at it again here.'),
    links: [
      {
        kind: 'report',
        projectId: p,
        id: match.id,
        label,
        ...(heading ? { heading: short(heading, 240) } : {})
      }
    ],
    reveal: true
  }
}
