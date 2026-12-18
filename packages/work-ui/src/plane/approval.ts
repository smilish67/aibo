import { useSyncExternalStore } from 'react'
import { Id, type AiboClient } from '@aibo/protocol'
import { usePlane } from './context.tsx'

type Client = Pick<AiboClient, 'request'>
const valid = (value: unknown): value is string => Id.safeParse(value).success
const resources = ['issues', 'labels', 'cycles', 'modules']

// Never derive a DELETE request from web storage, caller-supplied URLs or
// the inbox label. The authenticated Core resolves an approved action for
// this exact login. Its original Tier 2 guard independently consumes it.
export async function finalizePlaneApproval(
  client: Client,
  userId: string,
  workspaceId: string,
  approvalId: string
): Promise<boolean> {
  if (![userId, workspaceId, approvalId].every(valid)) return false
  const base = '/api/workspaces/' + workspaceId
  const row = await client.request<Record<string, unknown>>(base + '/plane-approvals/' + approvalId)
  if (
    !row ||
    row.ready !== true ||
    row.approvalId !== approvalId ||
    row.userId !== userId ||
    row.workspaceId !== workspaceId ||
    row.method !== 'DELETE' ||
    row.action !== 'plane.delete' ||
    !valid(row.projectId) ||
    !valid(row.targetId) ||
    typeof row.kind !== 'string' ||
    !resources.includes(row.kind) ||
    Object.keys(row).length !== 9
  )
    return false
  const path =
    row.kind === 'issues'
      ? base + '/issues/'
      : base + '/projects/' + row.projectId + '/' + row.kind + '/'
  const result = await client.request<{ id: string }>(
    path + row.targetId + '?approvalId=' + approvalId,
    { method: 'DELETE' }
  )
  if (result?.id !== row.targetId) throw new Error('삭제 결과를 확인할 수 없습니다.')
  return true
}

// A modal can close and reopen before the first response arrives.
const pending = new Set<string>()
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
function publish() {
  for (const fn of listeners) fn()
}
export function useDeletion(projectId: string, url: string) {
  const c = usePlane()
  const key = JSON.stringify([c.catalog.deviceId, c.p.userId, c.p.workspaceId, projectId, url])
  const busy = useSyncExternalStore(subscribe, () => pending.has(key))
  async function remove() {
    if (pending.has(key)) return
    pending.add(key)
    publish()
    try {
      await c.run(async () => {
        try {
          await c.client.request(url, { method: 'DELETE' })
        } catch (e) {
          const error = e as { status?: number; code?: string; details?: { approvalId?: unknown } }
          if (
            error.status !== 409 ||
            error.code !== 'approval_required' ||
            !valid(error.details?.approvalId)
          )
            throw e
          c.setDeleting(undefined)
          c.setManage(undefined)
          c.notify('받은 편지함에서 승인하면 즉시 삭제됩니다.')
          return
        }
        throw new Error('삭제 승인 요청을 확인할 수 없습니다.')
      })
    } finally {
      pending.delete(key)
      publish()
    }
  }
  return { busy, remove }
}
