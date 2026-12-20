import type { AssistantLink, BoardCard } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { visibleCard } from '../desk/board.ts'
import { saveArtifact } from './artifacts.ts'
import type { Answer } from './grounding.ts'
import { scrub } from './model.ts'
import { localLines } from './materials.ts'

// The caller decides what may leave Core. The model provides only Markdown,
// never links into the application, permissions, actions, or a storage scope.
export function presentation(text: string) {
  const first = text.split('\n', 1)[0]
  if (
    /(?:말로만|말로\s*해|대화로만|저장하지|남기지|쓰지\s*마|하지\s*마|하지\s*않|만들지|생성하지|한\s*줄로|짧게만|채팅으로만|보드에\s*올리지|기록하지|방법이|방법을|가능한지|예시로|정리하지)/u.test(
      first
    )
  )
    return 'speech'
  return /(?:조사(?:해|하자|하렴|를)|리서치|비교(?:해|하자|표|해봐|를)|분석(?:해|하자|을)|표로\s*(?:비교|정리|만들|보여|작성)|보고서(?:로|를|에)|근거(?:와|까지|를|도)\s*(?:같이|함께|포함|붙여|정리)|자료를?\s*(?:표로|한눈에)|\b(?:compare|research|report|summarize)\b)/iu.test(
    first
  )
    ? 'report'
    : 'auto'
}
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
function nameFrom(prompt: string, body: string) {
  const heading = /^#\s+(.{1,255})$/mu.exec(body)?.[1]
  const subject = prompt
    .split('\n', 1)[0]
    .replace(/(?:좀|를|을)?\s*(?:비교|분석|조사|정리|요약|리서치|표로|보고서).{0,30}$/u, '')
    .trim()
  const label = /비교/u.test(prompt) ? '비교' : /조사|리서치/u.test(prompt) ? '조사' : '정리'
  const topic = short(clean(subject), 40)
  return short(clean(heading ?? '') || (topic.length >= 2 ? topic + ' ' + label : label + ' 결과'), 86)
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
export function localReport(cards: BoardCard[], question: string) {
  const rows = cards.slice(0, 24)
  if (!rows.length) return
  const compare = /비교|표로|\bcompare\b/iu.test(question)
  function extract(c: BoardCard) {
    const source =
      typeof c.payload.summary === 'string' && c.payload.attachmentId
        ? c.payload.summary
        : c.payload.text || c.payload.summary || c.payload.url || c.payload.status
    if (typeof source !== 'string' || !source.trim()) return '본문이 없어 제목만 확인했습니다.'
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
        ? '선택한 ' + cards.length + '건 중 앞의 ' + rows.length + '건입니다. '
        : '') +
      '홈에 저장된 자료의 발췌입니다. 외부 출처는 조회하지 않았습니다.'
  ].join('\n')
}

/** Local evidence from the actual text. No generated conclusions when a
 * provider is unavailable or the selected content must stay on this device. */
export function localReview(cards: BoardCard[], goal: string) {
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
  const extract = localReport(cards, goal)!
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

export class StaleReview extends Error {}
async function checkBeforeSave(tx: Query, a: Actor, p: string, id: string, cards: BoardCard[]) {
  const active =
    await tx.one(sql`SELECT s.id FROM session_anchors s JOIN board_cards b ON b.id=s.id AND b.project_id=s.project_id
    WHERE s.id=${id} AND s.project_id=${p} AND s.user_id=${a.user.id} AND s.area_id=${a.areaId ?? 'main'}
    AND s.status='active' AND b.removed_at IS NULL`)
  if (!active) throw new StaleReview()
  for (const card of cards) {
    if (
      !(await tx.one(sql`SELECT b.id FROM board_cards b LEFT JOIN project_documents d ON d.card_id=b.id
      WHERE b.id=${card.id} AND b.project_id=${p} AND b.revision=${card.revision} AND b.removed_at IS NULL
      AND d.archived_at IS NULL AND ${visibleCard(a)}`))
    )
      throw new StaleReview()
  }
}

export async function report(
  ctx: Context,
  actor: Actor,
  projectId: string,
  sessionId: string,
  prompt: string,
  body: string,
  cards: BoardCard[],
  basis: 'model' | 'project' | 'selection',
  extra: AssistantLink[] = [],
  workSessionId?: string,
  verifyEvidence?: (tx: Query) => Promise<void>
): Promise<Answer> {
  const text = scrub(body).trim().slice(0, 64000)
  const title = scrub(nameFrom(prompt, text))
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
      ...(workSessionId ? { workSessionId } : {})
    },
    true,
    workSessionId
      ? async (tx) => {
          await checkBeforeSave(tx, actor, projectId, workSessionId, cards)
          await verifyEvidence?.(tx)
        }
      : verifyEvidence
  )
  const link: AssistantLink = { kind: 'report', projectId, id, label: title }
  return { text: summary, links: [link, ...extra.slice(0, 5)], target: { tabId: 'board', blockId: id } }
}

export async function findReport(
  ctx: Context,
  actor: Actor,
  p: string,
  input: string,
  prior?: AssistantLink,
  onlyCurrent = false
): Promise<Answer | undefined> {
  if (
    input.length > 220 ||
    /(?:만들|생성|분석해|조사해|삭제|작성|비교해|하지\s*마|취소|말고|저장|올리지|공유)/u.test(input)
  )
    return
  const requested = /(?:보여|열어|띄워|어디야|보자|찾아|다시\s*볼|짚어|가자|데려가)/u.test(input)
  if (!requested) return
  const explicit = /(?:보고서|(?:조사|분석)\s*결과|결과물|비교표|상세\s*내용|정리본)/.test(input)
  const recent = prior?.kind === 'report' && prior.projectId === p ? prior : undefined
  if (!explicit && (!recent || !/(?:항목|부분|근거|번|결론|두\s*번째|위치|다시|자세히)/u.test(input)))
    return
  const rows = await ctx.db.rows<{
    id: string
    payload_json: string
  }>(sql`SELECT id,payload_json FROM board_cards
    WHERE project_id=${p} AND card_type='artifact' AND removed_at IS NULL
    AND (personal=0 OR created_by=${actor.user.id})
    ${onlyCurrent && recent ? sql`AND id=${recent.id}` : sql.empty()}
    ORDER BY created_at DESC,id DESC LIMIT 60`)
  const list = rows
    .map((r) => ({ id: r.id, data: JSON.parse(r.payload_json) }))
    .filter((r) => r.data.artifactType === 'document' && typeof r.data.text === 'string')
  const match =
    (recent &&
      !/가장\s*최근|최신/u.test(input) &&
      list.find((v) => v.id === recent.id && input.includes(v.data.title))) ||
    list.find((v) => v.data.title && input.includes(v.data.title)) ||
    (recent && !/가장\s*최근|최신/u.test(input) ? list.find((v) => v.id === recent.id) : list[0])
  if (!match) return { text: '찾는 보고서가 홈에 없어요. 문서함의 휴지통을 확인해 주세요.' }
  const headings = [...String(match.data.text).matchAll(/^#{2,4}\s+(.+)$/gmu)].map((m) => clean(m[1]))
  const nth = input.match(/(첫|두|세|네|다섯|[1-9]\d?)\s*(?:번|째)/u)?.[1]
  const index = nth ? (Number(nth) || ['', '첫', '두', '세', '네', '다섯'].indexOf(nth)) - 1 : -1
  const heading = headings[index] ?? headings.find((h) => input.includes(h))
  const label = short(String(match.data.title || '보고서'), 180)
  const question = !!nth && !heading
  return {
    text: heading
      ? '“' + short(heading, 60) + '” 부분이에요.'
      : question
        ? '그 번호에 해당하는 소제목을 찾지 못했어요. 목차에서 확인할 수 있어요.'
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
