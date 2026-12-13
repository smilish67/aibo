import { z } from 'zod'
import { redactSecretLike } from '../../../../../shared/crash-reporting/crash-report-redaction'
import {
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { redactString } from '../../../../../shared/observability/redactor'
import type { WorkspaceLink } from '../area-catalog'

function unredacted(value: string): boolean {
  return redactSecretLike(value) === value && redactString(value) === value
}

// Keep the native identifiers intact or omit the row. Redacting part of a reference
// could point a later open action at an unrelated session.
const identifier = z.string().min(1).max(8192).refine(unredacted)
const label = z.string().min(1).max(160).refine(unredacted)
const timestamp = z.number().int().min(0).max(8640000000000000)
const schema = z.strictObject({
  id: identifier,
  entityId: identifier,
  providerSessionId: identifier.optional(),
  worktreeId: identifier,
  instance: identifier.optional(),
  projectId: identifier,
  host: z.custom<ExecutionHostId>(
    (v) =>
      typeof v === 'string' &&
      v.length <= 8192 &&
      unredacted(v) &&
      parseExecutionHostId(v)?.id === v
  ),
  kind: z.enum(['chat', 'terminal']),
  agent: identifier,
  title: label,
  workspaceTitle: label,
  createdAt: timestamp,
  capturedAt: timestamp
})
export type SessionSnapshot = z.infer<typeof schema>

export function isSessionSnapshot(row: unknown): row is SessionSnapshot {
  return schema.safeParse(row).success
}

export function archiveTitle(value: string | null | undefined, fallback: string): string {
  const name = value?.trim().replace(/\s+/g, ' ')
  return name && unredacted(name) ? name.slice(0, 160) : fallback
}

export function matchesSource(item: SessionSnapshot, link: WorkspaceLink | undefined): boolean {
  return (
    link?.id === item.worktreeId &&
    link.host === item.host &&
    link.projectId === item.projectId &&
    link.instance === item.instance
  )
}

export function tabIdentity(item: SessionSnapshot): string {
  return JSON.stringify([
    item.projectId,
    item.host,
    item.worktreeId,
    item.instance,
    item.kind,
    item.id,
    item.entityId,
    item.agent,
    item.createdAt
  ])
}

// A provider id may arrive after a terminal opens. Once known, an unrelated
// conversation in the same pane gets its own record, even for the same agent.
export function mergeSessions(
  previous: SessionSnapshot[],
  live: SessionSnapshot[]
): SessionSnapshot[] {
  if (live.length === 0) {
    return previous
  }
  const next = previous.slice()
  let changed = false
  for (const row of live) {
    const key = tabIdentity(row)
    const index = next.findIndex(
      (item) =>
        tabIdentity(item) === key &&
        (!row.providerSessionId ||
          !item.providerSessionId ||
          row.providerSessionId === item.providerSessionId)
    )
    if (index === -1) {
      next.unshift(row)
      changed = true
      continue
    }
    const old = next[index]
    if (old.providerSessionId && !row.providerSessionId) {
      continue
    }
    if (
      old.title !== row.title ||
      old.workspaceTitle !== row.workspaceTitle ||
      old.providerSessionId !== row.providerSessionId
    ) {
      next[index] = row
      changed = true
    }
  }
  return changed ? next : previous
}
