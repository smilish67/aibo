import { useEffect, useRef, useState } from 'react'
import { instructionLabel, projectPath, type WorkStep } from '@aibo/client'
import type { AssistantLink, AssistantSubject } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { scopePath } from './areas'
import { useHost, type Lead } from './shared'

export type Line = {
  id: string
  text: string
  mine?: boolean
  /** When it was said, once that is known. */
  at?: string
  /** The request this spoken sentence belongs to, until its full reply arrives. */
  turn?: string
  requestId?: string
  restored?: boolean
  restricted?: boolean
  anchorId?: string
  error?: boolean
  retry?: {
    id: string
    project: string
    text: string
    ids: string[]
    subject?: AssistantSubject
    delegation?: import('@aibo/client').Delegation
  }
  recovery?: { reason: string; online: boolean; retry: () => void; dismiss: () => void }
  links?: Lead[]
  trail?: Trail
}
/** How an answer came about. */
export type Trail = {
  steps: Pick<WorkStep, 'kind' | 'label' | 'failed'>[]
  pages: { url: string; title: string }[]
  files: { path: string; added: number; removed: number }[]
}
type Saved = { id: string; at?: string; links?: AssistantLink[] } & (
  { restricted: true } | { restricted: false; prompt: string; text: string; trail?: Trail }
)
type Cleared = { cleared: true; undoToken?: string; undoMs?: number }

const empty: Line[] = []
export type Live = { items: Line[]; opening?: Line[]; forget?: (saved: Set<string>) => void }

// Never evict a retry in favour of a restored message. Also keep the question
// paired with an online failure so a later retry can reuse its original ID.
export function bounded(rows: Line[]) {
  if (rows.length <= 200) return rows
  const keep = new Set(rows.flatMap((l) => (l.retry ? [l.retry.id] : [])))
  const important = (l: Line) => l.error || keep.has(l.id)
  let discard = rows.length - 200
  return rows.filter((l) => important(l) || discard-- <= 0).slice(-200)
}

function merge(saved: Saved[], live: Line[]) {
  const questions = new Map(live.filter((l) => l.mine).map((l) => [l.id, l]))
  const answers = new Map(live.filter((l) => l.requestId).map((l) => [l.requestId, l]))
  const seen = new Set<string>()
  const result: Line[] = []
  for (const turn of saved) {
    if (seen.has(turn.id)) continue
    seen.add(turn.id)
    const question = questions.get(turn.id)
    const answer = answers.get(turn.id)
    const trail = turn.restricted ? undefined : turn.trail
    const { at } = turn
    if (question) result.push({ ...question, at })
    // Without a question Aibo spoke up on its own.
    else if (!turn.restricted && turn.prompt)
      result.push({
        id: 'question/' + turn.id,
        at,
        mine: true,
        text: instructionLabel(turn.prompt),
        restored: true
      })
    if (answer) {
      const first = answer.links?.[0]
      // A refreshed receipt supersedes an obsolete pointer, never a live reply.
      if (
        (first?.kind === 'report' ||
          (first?.kind === 'board' && first.id) ||
          (!turn.restricted &&
            answer.links?.length === 1 &&
            (first?.kind === 'document' || first?.kind === 'issue'))) &&
        !turn.links?.length
      )
        result.push({ ...answer, at, trail, links: answer.links?.slice(1) })
      else result.push({ ...answer, at, trail })
    } else
      result.push({
        id: 'answer/' + turn.id,
        at,
        restored: true,
        restricted: turn.restricted,
        text: turn.restricted
          ? tr("The conversation wasn't saved, to protect your privacy.")
          : turn.text,
        links: turn.links,
        trail
      })
  }
  const at = new Date().toISOString()
  for (const line of live) {
    const id = line.mine ? line.id : (line.requestId ?? line.turn)
    if (!id || !seen.has(id)) result.push({ at, ...line })
  }
  return result
}

// Use the panel's project rather than the selected tab. A global issue or room
// can temporarily change who the user is speaking to.
export function useDisplayHistory(area: string, live: Live | []) {
  const { client, workspace, projectId: p, root, network, deviceId, writable, notify } = useHost()
  const path = p
    ? scopePath(projectPath(workspace.id, p) + '/conversation', area)
    : root + '/conversation'
  const scope = JSON.stringify([path, deviceId])
  const [snapshot, store] = useState<{ scope: string; turns: Saved[]; error?: boolean }>()
  const [version, refresh] = useState(0)
  const [deleting, mark] = useState<string>()
  const [receipt, remember] = useState<{ scope: string; token: string; until: number }>()
  const available = writable && receipt?.scope === scope ? receipt : undefined
  useEffect(() => {
    if (!receipt) return
    const timer = setTimeout(() => remember(undefined), receipt.until - performance.now())
    return () => clearTimeout(timer)
  }, [receipt])
  const current = writable && snapshot?.scope === scope ? snapshot : undefined
  const load = useRef<AbortController | null>(null)
  const busy = deleting === scope
  const reload = () => refresh((n) => n + 1)
  const batch = Array.isArray(live) ? undefined : live
  const rows = batch?.items ?? empty
  const saved = current?.turns ?? []
  useEffect(() => {
    if (!writable || busy || network !== 'online') return
    const controller = new AbortController()
    load.current = controller
    client
      .request<Saved[]>(path, { signal: controller.signal, headers: { 'X-Aibo-Device': deviceId } })
      .then(
        (turns) => {
          if (!controller.signal.aborted) store({ scope, turns })
        },
        () => {
          if (!controller.signal.aborted)
            store((prev) => ({ scope, turns: prev?.scope === scope ? prev.turns : [], error: true }))
        }
      )
    return () => controller.abort()
  }, [client, deviceId, scope, path, network, writable, busy, version])

  useEffect(
    () =>
      client.subscribe((e) => {
        if (
          e.type === 'aibo:reply' &&
          e.projectId === p &&
          (e.areaId ?? 'main') === area &&
          e.requestId &&
          !rows.some((l) => l.mine && l.id === e.requestId)
        ) {
          // A reload can finish while the previous window's POST is still running.
          // Fetch the missing question after its socket acknowledgement.
          reload()
        }
        if ((e.type === 'board:changed' || e.type === 'issue:changed') && e.projectId === p) {
          const pointsHere = (row: { links?: Lead[] }) =>
            row.links?.some((l) =>
              e.type === 'issue:changed'
                ? l.kind === 'issue' && l.id === e.issueId
                : (l.kind === 'report' || l.kind === 'board' || l.kind === 'document') &&
                  l.id === e.blockId
            )
          if (current?.turns.some(pointsHere) || rows.some(pointsHere)) reload()
        }
      }),
    [client, p, area, current, rows]
  )

  async function clear() {
    if (deleting || !writable) return
    mark(scope)
    load.current?.abort()
    try {
      const start = performance.now()
      const { undoToken, undoMs } = await client.request<Cleared>(path, {
        method: 'DELETE',
        headers: { 'X-Aibo-Device': deviceId },
        body: JSON.stringify({ undo: true })
      })
      batch?.forget?.(new Set(saved.map((t) => t.id)))
      store((prev) => (prev?.scope === scope ? { scope, turns: [] } : prev))
      // Leave time for the return trip without relying on the Core clock.
      const until = start + Math.min(10_000, undoMs ?? 0)
      remember(undoToken && until > performance.now() ? { scope, token: undoToken, until } : undefined)
    } catch {
      notify(tr("Couldn't clear the conversation. Check the connection and try again."))
    } finally {
      mark(undefined)
    }
  }

  async function undo() {
    if (deleting || !available) return
    mark(scope)
    load.current?.abort()
    try {
      await client.request(path, {
        method: 'POST',
        headers: { 'X-Aibo-Device': deviceId },
        body: JSON.stringify({ undoToken: available.token })
      })
    } catch {
      notify(tr("Couldn't bring the conversation back. Loading the current one again."))
    } finally {
      // Reload through GET. A restored receipt never becomes a live reply.
      remember(undefined)
      mark(undefined)
      reload()
    }
  }

  return {
    lines: writable
      ? bounded([...(batch?.opening ?? []), ...merge(saved, rows)])
      : bounded(rows.filter((l) => l.error)),
    error: current?.error,
    reload,
    clear,
    undo: available && !busy ? undo : undefined,
    busy,
    clearing: !!deleting,
    canClear: writable && (!!saved.length || rows.some((l) => !l.mine && !l.error))
  }
}
