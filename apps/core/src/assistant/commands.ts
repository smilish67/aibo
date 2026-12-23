import type { AssistantLink, Channel } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { createArea } from '../desk/areas.ts'
import { createDocument } from '../desk/documents.ts'
import { board } from '../desk/board.ts'
import { createProject } from '../security/workspaces.ts'
import { ensureAssistantChannel, listAssistantChannels } from '../work/channel-service.ts'
import { addIssue, assistantIssueTitle, issueLink } from './actions.ts'
import type { Answer } from './grounding.ts'
import type { Arguments } from './toolkit.ts'
type Intent = Arguments<'create'> & { verb: 'create' | 'open' | 'list' }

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
      text: !name
        ? '아직 등록된 항목이 없어요.'
        : i.resource === 'issue'
          ? '일치하는 이슈가 없어요.'
          : '“' + i.name + '” 검색 결과가 없어요.',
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

export async function resourceAction(
  ctx: Context,
  a: Actor,
  p: string | undefined,
  id: string,
  i: Intent,
  writeMemo: (project: string, title: string) => Promise<Answer>
): Promise<Answer> {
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
      {
        title: name || unused('새 문서', rows),
        mode: i.canvas ? 'edgeless' : 'page',
        markdown: i.content
      },
      id
    )
    return {
      text: '“' + doc.title + '” 문서를 만들었어요.',
      links: [toEntry({ ...doc, name: doc.title }).link],
      reveal: true
    }
  }
  if (i.resource === 'memo') {
    if (create)
      return i.content || name ? writeMemo(p, i.content || name!) : { text: '어떤 내용을 메모할까요?' }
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
  {
    if (create) return addIssue(ctx, a, p, id, name || '새 이슈')
    // Match the authorized user's search locally. Only the projected title
    // can enter the link, the open receipt or subsequent conversation.
    const rows = await ctx.db.rows<{ id: string; name: string; issueKey: string; title: string | null }>(
      sql`SELECT i.id,i.title AS name,i.issue_key AS "issueKey",${assistantIssueTitle} AS title
        FROM active_issues i WHERE i.project_id=${p}
        AND NOT EXISTS (SELECT 1 FROM issue_details d WHERE d.issue_id=i.id AND d.archived_at IS NOT NULL)
        ORDER BY i.sequence_id DESC`
    )
    return choose(
      i,
      rows.map((r) => ({
        name: r.name,
        link: issueLink(r, r.title)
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
