import { randomUUID } from 'node:crypto'
import type { PlaneCall, PlaneTransport } from '../src/main/tasks/plane-http'

export const fakeKey = 'plane_synthetic_fixture_only'
export const config = {
  api: 'v2',
  origin: 'https://project.invalid',
  workspace: 'example',
  allowCreate: true,
  allowEdit: true,
  key: fakeKey,
  remember: false
}
export function fakePlane(api: 'v1' | 'v2' = 'v2') {
  const calls: PlaneCall[] = []
  const project = { id: randomUUID(), name: '봄 전시', identifier: 'MAY' }
  const states = [
    { id: randomUUID(), name: '준비', group: 'unstarted', is_default: true },
    { id: randomUUID(), name: '작업 중', group: 'started' },
    { id: randomUUID(), name: '마침', group: 'completed' }
  ]
  const stateKey = api === 'v1' ? 'state' : 'state_id'
  const projectKey = api === 'v1' ? 'project' : 'project_id'
  const item = {
    id: randomUUID(),
    name: '전시 소개 문구 쓰기',
    priority: 'high',
    target_date: '2027-03-02',
    [stateKey]: states[0].id,
    [projectKey]: project.id,
    updated_at: '2026-12-12T01:02:03.123456Z',
    sequence_id: 17
  }
  const items: Record<string, unknown>[] = [item]
  const list = (rows: unknown[]) =>
    api === 'v1'
      ? { results: rows, next_page_results: false, next_cursor: '' }
      : { data: rows, has_more: false, next_cursor: null, pagination: { style: 'cursor' } }
  const transport: PlaneTransport = async (call) => {
    calls.push(call)
    const uri = new URL(call.url)
    const base = '/api/' + api + '/workspaces/example/projects/'
    if (
      !uri.pathname.startsWith(base) ||
      call.key !== fakeKey ||
      uri.hostname !== 'project.invalid'
    )
      throw Error('fixture target mismatch')
    const part = uri.pathname.slice(base.length)
    if (part === '') return { body: list([project]) }
    if (part === project.id + '/') return { body: project }
    if (part === project.id + '/states/') return { body: list(states) }
    if (part === project.id + '/work-items/') {
      if (call.method === 'GET') return { body: list(items) }
      if (call.method === 'POST') {
        const saved = {
          ...item,
          ...call.payload,
          id: randomUUID(),
          target_date: call.payload?.target_date ?? null,
          sequence_id: 18
        }
        items.push(saved)
        return { body: saved }
      }
    }
    const existing = items.find((x) => part === project.id + '/work-items/' + x.id + '/')
    if (!existing) throw Error('unrecognized synthetic path')
    if (call.method === 'PATCH')
      Object.assign(existing, call.payload, { updated_at: '2026-12-12T02:03:04.888888Z' })
    return { body: existing, etag: '"original"' }
  }
  return {
    transport,
    calls,
    project,
    item,
    items,
    states,
    writes: () => calls.filter((c) => c.method !== 'GET')
  }
}
export const memoryOnlyVault = {
  async available() {
    return false
  },
  async encrypt(): Promise<never> {
    throw Error('unavailable')
  },
  async decrypt(): Promise<never> {
    throw Error('unavailable')
  }
}
