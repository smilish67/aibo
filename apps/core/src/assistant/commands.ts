import type { AssistantLink, Channel } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { createArea } from '../desk/areas.ts'
import { createDocument } from '../desk/documents.ts'
import { board } from '../desk/board.ts'
import { createProject } from '../security/workspaces.ts'
import { ensureAssistantChannel, listAssistantChannels } from '../work/channel-service.ts'
import { addIssue } from './actions.ts'
import type { Answer } from './grounding.ts'
import { intent, type Intent } from './intent.ts'
import { scrub } from './model.ts'

const noun = {
  project: '프로젝트',
  area: '작업공간',
  document: '문서',
  memo: '메모',
  channel: '채널',
  issue: '이슈'
}
type Entry = { name: string; link: AssistantLink }
const linkToRoom = (c: Channel): AssistantLink => ({ kind: 'channel', id: c.id, label: '#' + c.name })
const normalize = (s: string) => s.normalize('NFKC').trim().toLowerCase()

// Use exact, visible targets only. A search result is never itself a write.
function choose(i: Intent, rows: Entry[], empty?: AssistantLink): Answer {
  const what = noun[i.resource]
  const name = i.name && normalize(i.name)
  const exact = name ? rows.filter((row) => normalize(row.name) === name) : []
  const found = exact.length
    ? exact
    : name
      ? rows.filter((row) => normalize(row.name).includes(name))
      : rows
  if (!found.length)
    return {
      text: name ? '“' + i.name + '” 검색 결과가 없어요.' : '아직 등록된 항목이 없어요.',
      links: empty ? [empty] : undefined
    }
  const links = found.slice(0, 12).map((row) => row.link)
  if (i.verb === 'open' && found.length === 1) {
    const first = links[0]
    return {
      text: '“' + first.label + '” 여기 있어요.',
      links,
      reveal: true,
      target:
        first.kind === 'channel'
          ? { tabId: 'channels', channelId: first.id }
          : first.kind === 'issue'
            ? { tabId: 'issues', blockId: first.id }
            : first.kind === 'board'
              ? { tabId: 'board', blockId: first.id }
              : undefined
    }
  }
  return {
    text:
      what +
      ' ' +
      found.length +
      '개를 찾았어요.' +
      (found.length > links.length ? ' 우선 ' + links.length + '개를 보여 드릴게요.' : ''),
    links
  }
}
const inventory = async (ctx: Context, a: Actor) =>
  ctx.db.rows<{ name: string; id: string }>(
    sql`SELECT name,id FROM projects WHERE workspace_id=${a.workspaceId} AND archived_at IS NULL ORDER BY name,id`
  )
const projectLink = ({ name, id }: { name: string; id: string }): Entry => ({
  name,
  link: { kind: 'project', projectId: id, label: name }
})
export async function projectNeeded(ctx: Context, a: Actor): Promise<Answer> {
  const available = (await inventory(ctx, a)).slice(0, 10)
  return available.length
    ? { text: '어느 프로젝트에서 할까요?', links: available.map((v) => projectLink(v).link) }
    : { text: '먼저 프로젝트 이름을 알려 주세요. 폴더도 함께 준비할게요.' }
}

const sections = [
  ['studio', '캐릭터 제작소', /^(?:캐릭터\s*)?제작소$|^스튜디오$/u],
  ['arcadia', '아르카디아', /^(?:아르카디아|지식\s*기반|지식\s*저장소)$/u],
  ['apps', '전역 앱', /^(?:내\s*앱|전역\s*앱|자동화)$/u],
  ['inbox', '받은 편지함', /^(?:받은\s*편지함|알림|승인함)$/u],
  ['search', '통합 검색', /^(?:통합\s*)?검색(?:창)?$/u]
] as const
const preferences = [
  ['voice', '음성 설정', /^(?:음성|목소리|보이스)(?:\s*모델)?\s*설정$/u],
  ['appearance', '캐릭터 표시', /^(?:외형|외관|크기|캐릭터|화면)\s*설정$/u],
  ['agents', '세션 에이전트', /^(?:세션|에이전트)(?:\s*에이전트)?\s*설정$/u],
  ['brain', '아이보 설정', /^(?:(?:아이보|브레인|모델)\s*)?설정(?:창)?$/u]
] as const
function navigation(input: string, p?: string): Answer | undefined {
  const key = input
    .trim()
    .replace(/^(?:아이보|아마데우스|크리스)(?:야|아)?[,\s]+/u, '')
    .replace(
      /(?:을|를|으로|로|에)?\s*(?:열어|보여|띄워|이동해|데려가|가자|어디야|어디\s*있어)\s*(?:줘|주세요|줄래|봐)?[?!.~]*$/u,
      ''
    )
    .trim()
  if (key === input.trim()) return
  const section = sections.find(([, , re]) => re.test(key))
  const setting = preferences.find(([, , re]) => re.test(key))
  const link: AssistantLink | undefined = section
    ? { kind: 'section', section: section[0], label: section[1] }
    : setting
      ? { kind: 'settings', page: setting[0], label: setting[1] }
      : p && /^(?:프로젝트\s*)?(?:홈|보드)$/u.test(key)
        ? { kind: 'board', projectId: p, label: '프로젝트 홈' }
        : undefined
  if (link) return { text: link.label + '에서 볼 수 있어요.', links: [link], reveal: true }
}
export async function command(
  ctx: Context,
  a: Actor,
  p: string | undefined,
  id: string,
  text: string,
  writeMemo: (project: string, title: string) => Promise<Answer>,
  recent?: AssistantLink
): Promise<Answer | undefined> {
  const view = navigation(text, p)
  if (view) return view
  // A follow-up can point back to the last actual result. It never repeats the action.
  if (
    recent &&
    /^(?:(?:방금|아까)\s*(?:만든|얘기한)?\s*(?:거|것|채널|문서|이슈|보고서)?\s*)?(?:거기|그거|그걸|그것|그\s*결과|다시|좀)?\s*(?:다시\s*)?(?:열어|보여|어디야|어디\s*있어|됐어|만들었어|생성했어|띄워)\s*(?:줘|봐|줄래|주세요)?[?!.~]*$/u.test(
      text
    )
  )
    return { text: '여기서 확인할 수 있어요.', links: [recent], reveal: true }
  if (
    recent?.kind === 'channel' &&
    (/^(?:ㅇㅇ|응|네|좋아|그래|오케이|알겠어|그래요)[.~!]*$/u.test(text) ||
      (text.length < 50 &&
        /(?:아무렇게나|아무거나|상관\s*없|아무\s*이름|채널\s*있잖|채널\s*말이야)/u.test(text) &&
        !intent(text)))
  ) {
    const rooms = [
      ...(await listAssistantChannels(ctx.db, a, p)),
      ...(p ? await listAssistantChannels(ctx.db, a) : [])
    ]
    const previous = rooms.find((c) => c.id === recent.id)
    return previous
      ? { text: '#' + previous.name + '에서 바로 대화하면 돼요.', links: [linkToRoom(previous)] }
      : { text: '지금은 그 채널을 열 수 없어요.' }
  }
  const i = intent(text)
  if (!i) return
  if (scrub(text) !== text) return { text: '인증 정보처럼 보이는 부분을 빼고 다시 알려 주세요.' }
  const name = i.name
  const create = i.verb === 'create'
  const guard = (action: string, label: string, projectId?: string) =>
    ctx.security.guard(a, { tier: 1, action, label, projectId })
  if (i.resource === 'channel') {
    const project = i.workspace ? undefined : p
    const link: AssistantLink = { kind: 'section', section: 'channels', label: '채널' }
    if (!create) {
      const rows = (await listAssistantChannels(ctx.db, a, project)).filter(
        (c) => !i.access || c.kind === i.access
      )
      if (!i.workspace && p && i.name)
        rows.push(
          ...(await listAssistantChannels(ctx.db, a)).filter((c) => !i.access || c.kind === i.access)
        )
      return choose(
        i,
        rows.map((c) => ({ name: c.name, link: linkToRoom(c) })),
        link
      )
    }
    const { channel, created } = await ensureAssistantChannel(ctx, a, project, id, {
      name,
      kind: i.access
    })
    const access = channel.kind === 'private' ? '비공개' : '공개'
    return {
      text: created
        ? '#' + channel.name + ' 채널을 ' + access + '로 만들었어요.'
        : '#' + channel.name + ' 채널이 이미 있어요.',
      links: [linkToRoom(channel)],
      reveal: true,
      target: { tabId: 'channels', channelId: channel.id }
    }
  }
  if (i.resource === 'project') {
    const rows = await inventory(ctx, a)
    if (!create) return choose(i, rows.map(projectLink))
    const same = rows.find((row) => row.id === id)
    if (same)
      return { text: '이 프로젝트에서 이어갈 수 있어요.', links: [projectLink(same).link], reveal: true }
    const title = name || unused('새 프로젝트', rows)
    await guard('project.create', '프로젝트 만들기')
    const result = await createProject(ctx, a, { name: title }, id)
    return {
      text: '“' + result.name + '” 프로젝트를 만들었어요.',
      links: [projectLink(result).link],
      reveal: true
    }
  }
  if (!p) return projectNeeded(ctx, a)
  if (i.resource === 'area') {
    const rows = await ctx.db.rows<{ id: string; name: string }>(sql`SELECT id,name FROM project_areas
       WHERE project_id=${p} AND user_id=${a.user.id} ORDER BY created_at,id`)
    if (!rows.some((r) => r.id === 'main')) rows.unshift({ id: 'main', name: '기본' })
    const toEntry = (r: { id: string; name: string }): Entry => ({
      name: r.name,
      link: { kind: 'area', projectId: p, areaId: r.id, label: r.name }
    })
    if (!create || (name && rows.some((row) => row.name === name)))
      return choose({ ...i, verb: create ? 'open' : i.verb }, rows.map(toEntry))
    const prior = rows.find((row) => row.id === id)
    if (prior)
      return { text: '이 작업공간에서 이어갈 수 있어요.', links: [toEntry(prior).link], reveal: true }
    await guard('project.edit', '작업공간 만들기', p)
    const area = await createArea(ctx, a, p, { name: name || unused('새 작업공간', rows) }, id)
    return {
      text: '“' + area.name + '” 작업공간을 만들었어요.',
      links: [toEntry(area).link],
      reveal: true
    }
  }
  if (i.resource === 'document') {
    if (
      /(?:최근\s*문서|드라이브|구글|자료로|정리|내용으로|요약|초안|작성해|마크다운|템플릿|보고서)/u.test(
        text
      ) &&
      !/[“"'‘「]/u.test(text)
    )
      return
    const rows = await ctx.db.rows<{ id: string; name: string; mode: 'page' | 'edgeless' }>(
      sql`SELECT d.card_id AS id,d.title AS name,d.default_mode AS mode FROM project_documents d JOIN board_cards b ON d.card_id=b.id
      WHERE b.project_id=${p} AND d.archived_at IS NULL ORDER BY d.updated_at DESC,d.card_id`
    )
    const toEntry = (r: (typeof rows)[number]): Entry => ({
      name: r.name,
      link: { kind: 'document', id: r.id, projectId: p, label: r.name || '제목 없음', mode: r.mode }
    })
    if (!create) return choose(i, rows.map(toEntry))
    const old = rows.find((r) => r.id === id)
    if (old) return { text: '이 문서에서 이어갈 수 있어요.', links: [toEntry(old).link], reveal: true }
    await guard('document.edit', '문서 만들기', p)
    const doc = await createDocument(
      ctx,
      a,
      p,
      { title: name || unused('새 문서', rows), mode: i.canvas ? 'edgeless' : 'page' },
      id
    )
    return {
      text: '“' + doc.title + '” 문서를 만들었어요.',
      links: [toEntry({ ...doc, name: doc.title }).link],
      reveal: true
    }
  }
  if (i.resource === 'memo') {
    if (create) return name ? writeMemo(p, name) : { text: '어떤 내용을 메모할까요?' }
    const cards = await board(ctx, a, p)
    return choose(
      i,
      cards
        .filter(
          (c) => c.cardType === 'material' && !c.payload.documentId && typeof c.payload.text === 'string'
        )
        .map((c) => ({
          name: String(c.payload.title || ''),
          link: {
            kind: 'board',
            projectId: p,
            id: c.id,
            label: String(c.payload.title || '메모').slice(0, 260)
          }
        }))
    )
  }
  if (i.resource === 'issue') {
    if (create) return addIssue(ctx, a, p, id, name || '새 이슈')
    if (!name || /^(?:남은|진행|미완료|마감|오늘|예정|완료)|\b[A-Z][A-Z0-9]*-\d+/i.test(name)) return
    const rows = await ctx.db.rows<{ id: string; name: string; key: string }>(
      sql`SELECT id,title AS name,issue_key AS key FROM active_issues WHERE project_id=${p} ORDER BY sequence_id DESC`
    )
    return choose(
      i,
      rows.map((r) => ({
        name: r.name,
        link: { kind: 'issue', id: r.id, label: r.key + ' · ' + r.name.slice(0, 200) }
      }))
    )
  }
}

function unused(prefix: string, rows: { name: string }[]) {
  const names = new Set(rows.map((r) => r.name))
  let v = prefix
  for (let n = 2; names.has(v); n++) v = prefix + ' ' + n
  return v
}
