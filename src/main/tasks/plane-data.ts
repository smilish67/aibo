import { z } from 'zod'
import type {
  PlaneConnection,
  PlaneItem,
  PlaneProject,
  PlaneState,
  PlaneValues
} from '../../shared/tasks'
import { day, parse, priority, TaskError, title, uuid } from './schema'

type Api = PlaneConnection['api']
export const invalidReply = 'Plane 응답이 올바르지 않아요. 설정에서 API 버전을 확인해 주세요.'
const label = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u)
const project = z.object({ id: uuid, name: label, identifier: label.nullish() })
export function projectRow(value: unknown): PlaneProject {
  const p = parse(project, value, invalidReply)
  return { id: p.id, name: p.name, code: p.identifier ?? '' }
}
const state = z.object({
  id: uuid,
  name: label,
  group: label,
  is_default: z.boolean().nullish(),
  default: z.boolean().nullish()
})
export function stateRow(value: unknown): PlaneState {
  const s = parse(state, value, invalidReply)
  return { id: s.id, name: s.name, group: s.group, preferred: s.is_default ?? s.default ?? false }
}
const item = z.object({
  id: uuid,
  name: label,
  priority: priority.nullish(),
  target_date: day.nullish(),
  updated_at: z.string().min(1).max(100).nullish(),
  identifier: label.nullish(),
  sequence_id: z.number().int().nullish(),
  archived_at: z.string().nullish(),
  deleted_at: z.string().nullish(),
  is_draft: z.boolean().nullish()
})
export function itemRow(value: unknown, api: Api, project: PlaneProject): PlaneItem {
  const r = parse(item, value, invalidReply)
  const record = value as Record<string, unknown>
  const owner = record[api === 'v2' ? 'project_id' : 'project']
  if (owner && owner !== project.id) throw new TaskError(invalidReply)
  const state = record[api === 'v2' ? 'state_id' : 'state']
  const updated = r.updated_at && Number.isFinite(Date.parse(r.updated_at)) ? r.updated_at : ''
  return {
    id: r.id,
    title: r.name,
    priority: r.priority ?? 'none',
    state: state == null ? '' : parse(uuid, state, invalidReply),
    due: r.target_date ?? undefined,
    updated: r.archived_at || r.deleted_at || r.is_draft ? '' : updated,
    code:
      r.identifier ??
      (r.sequence_id == null ? '' : (project.code ? project.code + '-' : '#') + r.sequence_id)
  }
}

export const previewSchema = z.strictObject({
  token: uuid,
  id: uuid.optional(),
  values: z.strictObject({ title, priority, due: day.optional(), state: uuid })
})
export const fieldNames = ['title', 'priority', 'due', 'state'] as const
export function makePatch(api: Api, after: PlaneValues, before?: PlaneItem) {
  const keys = {
    title: 'name',
    priority: 'priority',
    due: 'target_date',
    state: api === 'v2' ? 'state_id' : 'state'
  }
  const fields = fieldNames.filter((k) =>
    !before ? k !== 'due' || after.due : before[k] !== after[k]
  )
  const payload: Record<string, string | null> = {}
  for (const k of fields) payload[keys[k]] = after[k] ?? null
  return { fields, payload }
}

const cursor = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[!-~]+$/)
const list = z.array(z.unknown()).max(200)
const v1Page = z.object({ results: list, next_page_results: z.boolean(), next_cursor: z.unknown() })
const v2Page = z.object({ data: list, has_more: z.boolean(), next_cursor: z.unknown() })
export function page(value: unknown, api: Api) {
  if (api === 'v1' && Array.isArray(value))
    return { rows: parse(list, value, invalidReply), cursor: undefined }
  if (api === 'v1') {
    const p = parse(v1Page, value, invalidReply)
    return {
      rows: p.results,
      cursor: p.next_page_results ? parse(cursor, p.next_cursor, invalidReply) : undefined
    }
  }
  const p = parse(v2Page, value, invalidReply)
  return {
    rows: p.data,
    cursor: p.has_more ? parse(cursor, p.next_cursor, invalidReply) : undefined
  }
}
export function unique<T extends { id: string }>(rows: T[], cap: number) {
  if (rows.length > cap)
    throw new TaskError(
      '한 번에 읽을 수 있는 항목은 ' + cap + '개까지예요. 앞서 읽은 항목은 그대로 두었어요.'
    )
  if (new Set(rows.map((row) => row.id)).size !== rows.length)
    throw new TaskError('페이지를 읽는 동안 Plane 목록이 바뀌었어요. 새로고침해 주세요.')
  return rows
}
