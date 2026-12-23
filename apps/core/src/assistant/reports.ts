import type { AssistantLink, BoardCard } from '@aibo/protocol'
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
const titleOf = (c: BoardCard) => short(String(c.payload.title || '자료'), 100)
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
  return short(clean(heading ?? '') || '검토 결과', 86)
}
function brief(body: string) {
  const prose = body
    .split('\n')
    .map((s) => s.trim())
    .find((s) => s && !/^(?:#|>|[-|*+] |\||\x60{3}|\d+[.)] |!\[)/u.test(s) && !s.includes('|'))
  if (!prose) return
  const line = clean(prose).replace(/^(?:요약|결론|핵심)\s*[:：-]\s*/u, '')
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
export function localReport(cards: BoardCard[], layout?: 'sections' | 'table') {
  const rows = cards.slice(0, 24)
  if (!rows.length) return
  const compare = layout === 'table'
  function extract(c: BoardCard) {
    const source =
      typeof c.payload.summary === 'string' && c.payload.attachmentId
        ? c.payload.summary
        : c.payload.text || c.payload.summary || c.payload.url || c.payload.status
    if (typeof source !== 'string' || !source.trim()) return '본문이 없어 제목만 확인했어요.'
    const excerpt = scrub(plain(source))
    return short(excerpt, 480) + (excerpt.length > 480 ? '…' : '')
  }
  const title = compare ? '자료 비교' : '자료 정리'
  const lines = compare
    ? [
        '| 자료 | 확인한 내용 |',
        '| --- | --- |',
        ...rows.map((c) => '| ' + plain(titleOf(c)) + ' | ' + extract(c) + ' |')
      ]
    : rows.map((c) => '## ' + plain(titleOf(c)) + '\n\n' + extract(c) + '\n')
  return [
    '# ' + title,
    '',
    rows.length + '건에서 확인할 수 있는 내용을 모았어요.',
    '',
    ...lines,
    '',
    '> ' +
      (cards.length > rows.length
        ? '선택한 ' + cards.length + '건 중 앞의 ' + rows.length + '건이에요. '
        : '') +
      '홈에 저장된 자료의 발췌예요. 외부 출처는 조회하지 않았어요.'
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
      const todo = s.match(/^(?:\[ \]|할\s*일\s*[:：]|TODO\s*[:：])\s*(.+)$/iu)
      if ((!todo && !/[?？]$/u.test(s)) || (todo && !todo[1].replaceAll('[가림]', '').trim())) continue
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
    '# 질문과 할 일',
    '',
    '읽은 부분에서 질문 ' + questions.size + '개와 남은 일 ' + tasks.size + '개를 추렸어요.',
    '',
    ...section('확인할 질문', questions),
    ...section('남은 일', tasks),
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
  const summary = brief(text) || '자세한 내용을 정리했어요.'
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
  const unavailable = { text: '찾는 보고서가 홈에 없어요. 문서함의 휴지통을 확인해 주세요.' }
  const selected = input.target === 'latest' ? undefined : ref?.kind === 'report' ? ref.id : undefined
  if (input.target !== 'latest' && !selected) return unavailable
  if (input.section && input.heading) return { text: '소제목이나 번호 중 하나만 골라 주세요.' }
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
  const label = short(String(match.data.title || '보고서'), 180)
  const question = !!(input.section || input.heading) && !heading
  return {
    text: heading
      ? '“' + short(heading, 60) + '” 부분이에요.'
      : question
        ? '해당 소제목을 찾지 못했어요. 목차에서 확인할 수 있어요.'
        : '여기에서 다시 볼 수 있어요.',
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
