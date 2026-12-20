import type { Message } from '@aibo/protocol'
import { sql, type Query } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { issueLinks } from '../work/buzz-links.ts'
import { getChannel, list, visible } from '../work/common.ts'
import { assistantMention as mention } from '../work/messages.ts'
import { projectIssues } from './grounding.ts'
import { scrub } from './model.ts'

const question = /\?|^(?:질문|문의|Q)\s*[:：]|(?:나요|까요|는지요|습니까)[.!]?$/iu
const pending =
  /^(?:\[ \]|todo\b|pending\b|action items?\b|남은\s*(?:일|작업|과제)|할\s*일|미완료|미결|후속\s*작업|다음\s*작업|해야\s*할\s*일)|(?:필요(?:해요|합니다|함)?|해야\s*(?:해요|합니다|함|돼요)|대기\s*중|미정|예정|남았(?:어요|습니다))[.!]?$/iu
const closed = /(?:완료됨|완료했|해결됨|취소됨|없(?:음|어요|습니다)|(?<!미)완료)[.!]?$/u
const sensitive =
  /비밀|비번|패스워드|인증\s*(?:번호|코드)|토큰|암호|보안\s*코드|(?:api|access|private)[ _-]?key|password|passwd|secret|token|cookie|authorization|database_url|로그인\s*코드|일회용|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)\S+|bearer|\botp\b|\b2fa\b|\d{3}[- ]?\d{3}|[a-z0-9_-]{32,}|:\/\/|www\.|[<>`]|\]\(/iu

// Treat excerpts as plain quotes. Check before clipping so a cut cannot
// expose the beginning of a credential, link or mention.
function excerpt(raw: string) {
  const line = raw
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  if (sensitive.test(line) || scrub(line) !== line || mention.test(line)) return ''
  return line
    .replace(/\S+/gu, (word) => (word.includes('@') ? '' : word))
    .replace(/ +/gu, ' ')
    .replace(/^\s*[-*•]\s+/u, '')
    .trim()
}

function clip(text: string) {
  const chars = Array.from(text)
  return chars.slice(0, 120).join('') + (chars.length > 120 ? '…' : '')
}

type Part = '질문' | '남은 일' | '첨부 파일' | '연결된 이슈'
type Selection = 'all' | Set<string>
function recapRequest(body: string): Selection | undefined {
  if (
    /^(?:(?:please )?(?:summari[sz]e|recap) (?:this |the )?thread|thread (?:recap|summary)|recap)$/i.test(
      body
    )
  )
    return 'all'
  const text = body.replace(/\s+/gu, '')
  const scope = /^(?:이|현재)?(?:스레드|대화|논의|답글)(?:의|에서|를|을|에선|에)?/u
  const request = /(?:정리|요약|모아|알려|보여|뽑아|찾아)(?:해)?(?:줘|주세요|줄래|봐|부탁해)?$/u
  if (!scope.test(text) && !request.test(text)) return
  const subject = text
    .replace(scope, '')
    .replace(request, '')
    .replace(/(?:을|를|좀|짧게|간단히)$/u, '')
  if (/^(?:내용|핵심|요점|짧게|간단히)?$/u.test(subject)) return 'all'
  const names: Record<Part, RegExp> = {
    질문: /^질문들?$/u,
    '남은 일': /^(?:남은(?:일|작업|과제)|할일|미완료작업)$/u,
    '첨부 파일': /^(?:첨부|첨부파일|파일)$/u,
    '연결된 이슈': /^연결된이슈$/u
  }
  const parts = subject.replace(/만$/u, '').split(/과(?!제)|와|이랑|,|및/u)
  const labels = new Set<string>()
  for (const word of parts) {
    const label = Object.entries(names).find(([, match]) => match.test(word))?.[0]
    if (!label) return
    labels.add(label)
  }
  return subject.endsWith('만') ? labels : 'all'
}

type Entry = { id: string; body: string }
async function recap(tx: Query, a: Actor, source: Message, part: Selection) {
  const room = source.channelId
  const root = source.parentMessageId ?? source.id
  // Keep the original question even in long threads. A later concurrent
  // message must not change which conversation this request summarizes.
  const rows = await tx.rows<Entry>(sql`
    SELECT m.id,substr(m.content_md,1,2049) AS body
    FROM messages m JOIN channels c ON c.id=m.channel_id
    WHERE ${visible(a)} AND c.id=${room} AND m.author_type='user' AND m.deleted_at IS NULL
      AND (m.id=${root} OR m.parent_message_id=${root}) AND m.created_at<${source.createdAt}
    ORDER BY CASE WHEN m.id=${root} THEN 0 ELSE 1 END, m.created_at DESC,m.id DESC LIMIT 32`)
  const items: Record<Part, Set<string>> = {
    질문: new Set(),
    '남은 일': new Set(),
    '첨부 파일': new Set(),
    '연결된 이슈': new Set()
  }
  const ids = [source.id]
  let topic = ''
  for (const row of rows.slice(0, 31)) {
    if (mention.test(row.body)) continue
    ids.push(row.id)
    const lines = row.body.split(/\r?\n/u)
    if (Array.from(row.body).length === 2049) lines.pop()
    for (const raw of lines) {
      for (const line of excerpt(raw).split(/(?<=[?!.])\s+/u)) {
        if (!line) continue
        if (question.test(line)) items.질문.add(clip(line))
        else if (pending.test(line) && !closed.test(line)) items['남은 일'].add(clip(line))
        else if (row.id === root && !topic) topic = clip(line)
      }
    }
  }
  if (part === 'all' || part.has('첨부 파일')) {
    const files = await tx.rows<{ filename: string }>(sql`
      SELECT filename FROM attachments WHERE workspace_id=${a.workspaceId} AND message_id IN (${list(ids)})
      ORDER BY created_at DESC,id DESC LIMIT 8`)
    for (const file of files) {
      const name = excerpt(file.filename)
      if (name) items['첨부 파일'].add(clip(name))
    }
  }
  if (part === 'all' || part.has('연결된 이슈')) {
    for (const { linkedIssue } of await issueLinks(tx, a, room, ids))
      if (linkedIssue.status === 'active') items['연결된 이슈'].add(linkedIssue.issueKey)
  }

  const sections: string[] = []
  if (part === 'all' && topic) sections.push('원글 · ' + topic)
  for (const [label, values] of Object.entries(items)) {
    if ((part !== 'all' && !part.has(label)) || !values.size) continue
    const lines = [...values].slice(0, 4).map((v) => '• ' + v)
    if (values.size > lines.length) lines.push('외 ' + (values.size - lines.length) + '건')
    sections.push([label, ...lines].join('\n'))
  }
  if (!sections.length)
    return part === 'all'
      ? '이 스레드에서 정리할 내용을 찾지 못했어요. 질문이나 남은 일이 있는 원글에 답장으로 요청해 주세요.'
      : '이 스레드에서 ‘' + [...part].join(' · ') + '’에 해당하는 내용을 찾지 못했어요.'
  if (rows.length > 31) sections.unshift('원글과 요청 전 최근 답글 30개에서 뽑았어요.')
  return sections.join('\n\n')
}

export async function mentionAnswer(ctx: Context, a: Actor, p: string, source: Message) {
  const unsupported =
    '이 스레드 요약이나 이슈 상태 조회를 요청해 주세요. 개인 자료를 조회하거나 작업을 실행하지 않았어요.'
  if (source.contentMd.length > 256) return unsupported
  const body = source.contentMd
    .replace(mention, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^[,，]\s*|[.!?。？]+$/gu, '')
    .trim()
  const part = recapRequest(body)
  if (part) return (tx: Query) => recap(tx, a, source, part)

  // Only explicit read requests can use the project issue reader. Never
  // interpret a key in quoted thread text or a write request as a lookup.
  const read = body
    .replace(/\s+/gu, '')
    .replace(/(?:확인|알려|보여|찾아|정리|요약)(?:해)?(?:줘|주세요|줄래)?$/u, '')
  const query = read
    .replace(/(?:상태|진행상황|목록)(?:은|는|을|를)?$/u, '')
    .replace(/(?:의|를|을|은|는)$/u, '')
  const key = /^(?:이슈|티켓)?([A-Z][A-Z0-9]{0,9}-[1-9]\d{0,8})(?:이슈|티켓)?$/iu.exec(query)?.[1]
  const remaining = /^(?:남은|미완료)?(?:이슈|티켓)$|^할일$/u
  if (!key && !remaining.test(query) && read !== '진행상황') return unsupported
  const room = await getChannel(ctx.db, a, source.channelId)
  if (!p || room.projectId !== p) return '프로젝트 이슈 조회는 해당 프로젝트 채널에서 요청해 주세요.'
  const answer = await projectIssues(ctx, p, key ?? body)
  if (!answer) return unsupported
  return answer.text
    .split('\n')
    .map((line) => {
      if (sensitive.test(line) || scrub(line) !== line || mention.test(line))
        return '민감한 정보가 포함된 이슈는 표시하지 않았어요.'
      // A promoted message can start with a person's handle. Quote it
      // without creating a new notification or changing the title.
      return line.replace(/(^|\s)(@.+?)(?=\s@| — |$)/gu, '$1“$2”')
    })
    .join('\n')
}
