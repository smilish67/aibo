import { useEffect, useMemo, useRef, useState } from 'react'
import type { AiboClient } from '@aibo/protocol'
import type { Patch, Row } from './model.ts'

type Snapshot = { data?: Row[]; error?: boolean }
type Edit = { id: string; changes: Partial<Row> }

// Mounted once per workspace and scope. Keep in-flight changes separate from
// acknowledged rows so a socket refresh cannot undo a later local selection.
export function useIssueRows(client: AiboClient, url: string, version: number) {
  const [snapshot, setSnapshot] = useState<Snapshot>({})
  const [pending, setPending] = useState<Edit[]>([])
  const tails = useRef(new Map<string, Promise<boolean>>())
  const generation = useRef(0)
  useEffect(() => {
    const request = ++generation.current
    client.request<Row[]>(url).then(
      (data) => {
        if (generation.current === request) setSnapshot({ data })
      },
      () => {
        if (generation.current === request) setSnapshot({ error: true })
      }
    )
    return () => {
      generation.current++
    }
  }, [client, url, version])

  // Invalidate pre-write reads. The controller also requests a fresh list
  // after each commit to reconcile other clients' writes and permissions.
  function commit(id: string, saved?: Row, created = false) {
    generation.current++
    setSnapshot((current) => {
      const rows = current.data
      if (!rows) return current
      if (!saved) return { data: rows.filter((r) => r.id !== id) }
      // An older PATCH response must never reinsert a just-deleted issue.
      if (created && !rows.some((r) => r.id === id)) return { data: [saved, ...rows] }
      return { data: rows.map((r) => (r.id === id ? saved : r)) }
    })
  }

  function enqueue(id: string, changes: Patch, save: () => Promise<boolean>) {
    const { archived, attachmentIds: _files, ...fields } = changes
    const edit: Edit = { id, changes: fields }
    if (archived !== undefined) edit.changes.archivedAt = archived ? new Date().toISOString() : null
    setPending((items) => [...items, edit])
    // Serialize each issue separately. Rapid picks must reach Core in the
    // same order they were made, including when the earlier write fails.
    const last = tails.current.get(id)
    const request = (last ? last.then(save) : save()).finally(() => {
      setPending((items) => items.filter((item) => item !== edit))
      if (tails.current.get(id) === request) tails.current.delete(id)
    })
    tails.current.set(id, request)
    return request
  }

  const data = useMemo(() => {
    if (!pending.length) return snapshot.data
    const changes = new Map<string, Partial<Row>>()
    for (const edit of pending) changes.set(edit.id, { ...changes.get(edit.id), ...edit.changes })
    return snapshot.data?.map((r) => {
      const patch = changes.get(r.id)
      if (!patch) return r
      return {
        ...r,
        ...patch,
        assigneeId: patch.assigneeIds ? (patch.assigneeIds[0] ?? null) : r.assigneeId
      }
    })
  }, [snapshot.data, pending])
  return { data, error: snapshot.error, enqueue, commit }
}
