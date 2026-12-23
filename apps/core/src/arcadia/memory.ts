import { randomUUID } from 'node:crypto'
import { Id } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { cron, due, localDay } from '../apps/clock.ts'
import {
  append,
  home,
  saveIndex,
  topicName,
  turn,
  type Nominate,
  type Note,
  type Scope
} from './files.ts'
import { approvedIndex, candidate, patterns, redact, supports, type Question } from './patterns.ts'

export function scopeOf(actor: Actor): Scope {
  return { workspaceId: Id.parse(actor.workspaceId), userId: Id.parse(actor.user.id) }
}

// The membership row is the cross-process mutex for this user's files. SQLite already
// has BEGIN IMMEDIATE. Never call global db/security methods while holding the lock.
export async function lock(tx: Query, scope: Scope, write: boolean) {
  const membership = await tx.one<{ role: string }>(sql`SELECT role FROM workspace_members
 WHERE workspace_id=${scope.workspaceId} AND user_id=${scope.userId}
 ${tx.dialect === 'pg' ? sql`FOR UPDATE` : sql``}`)
  if (!membership || (write && membership.role === 'guest')) fail(403, 'forbidden')
}

const scoped = (s: Scope) => sql`workspace_id=${s.workspaceId} AND user_id=${s.userId}`

export async function record(
  ctx: Context,
  actor: Actor,
  sessionId: string,
  input: Record<string, unknown>
) {
  const scope = scopeOf(actor)
  Id.parse(sessionId)
  const event = turn.parse(input)
  event.text = redact(event.text)
  if (actor.role === 'guest') fail(403, 'forbidden')
  const authorize = async (tx: Query) => {
    await lock(tx, scope, true)
    const project = await tx.one(sql`SELECT id FROM projects WHERE id=${event.projectId}
 AND workspace_id=${scope.workspaceId} AND archived_at IS NULL`)
    if (!project) fail(404, 'project_not_found')
    const anchor = await tx.one(sql`SELECT id FROM session_anchors WHERE id=${sessionId}
 AND (user_id<>${scope.userId} OR project_id<>${event.projectId})`)
    if (anchor) fail(403, 'wrong_session')
  }
  // Only a trusted in-process caller can receive this one-shot capability.
  // The model never controls actor, project, source, timestamp or note content.
  const bind = typeof input.bindCandidate === 'function' ? input.bindCandidate : undefined
  const rule = bind && event.role === 'user' ? candidate(event.text) : undefined
  const write = await ctx.db.transaction(async (tx) => {
    await authorize(tx)
    const now = new Date()
    if (rule) {
      // Same-millisecond turns still need a deterministic revision order.
      const last = await tx.one<{
        created_at: string
      }>(sql`SELECT created_at FROM arcadia_notes WHERE ${scoped(scope)}
 AND project_id=${event.projectId} ORDER BY created_at DESC LIMIT 1`)
      if (last && last.created_at >= now.toISOString()) now.setTime(Date.parse(last.created_at) + 1)
    }
    return append(await home(ctx.dataRoot, scope), scope, sessionId, event, rule, now)
  })
  if (!bind || !write) return
  let used = false
  const nominate: Nominate = async (topic) => {
    if (used || !topicName.safeParse(topic).success) return false
    used = true
    return ctx.db.transaction(async (tx) => {
      await authorize(tx)
      const note = await write(topic)
      await tx.rows(sql`INSERT INTO arcadia_notes(id,workspace_id,user_id,project_id,source_transcript_id,content_md,status,created_at)
 VALUES(${note.id},${scope.workspaceId},${scope.userId},${note.projectId},${note.sourceTranscriptId},${note.contentMd},${note.status},${note.createdAt})`)
      return true
    })
  }
  await bind(nominate)
}

// Keep append-only history intact, but exclude retired projects at the common
// source for the UI, the nightly index and live conversation context.
export function notes(tx: Query, scope: Scope, projectId?: string) {
  return tx.rows<Note>(sql`SELECT id,content_md AS "contentMd",project_id AS "projectId",
 source_transcript_id AS "sourceTranscriptId",status,created_at AS "createdAt"
 FROM arcadia_notes WHERE ${scoped(scope)} ${projectId ? sql`AND project_id=${projectId}` : sql``}
 AND (project_id IS NULL OR EXISTS (SELECT 1 FROM projects p
 WHERE p.id=arcadia_notes.project_id AND p.workspace_id=arcadia_notes.workspace_id AND p.archived_at IS NULL))
 ORDER BY created_at,id`)
}

async function questionHistory(tx: Query, scope: Scope, acceptedOnly = false) {
  const rows = await tx.rows<
    Omit<Question, 'evidenceTranscriptIds'> & { ids: string }
  >(sql`SELECT id,pattern_summary AS "patternSummary",
 proposed_rule_md AS "proposedRuleMd",evidence_transcript_ids_json AS ids,status,shown_date AS "shownDate"
 FROM arcadia_morning_questions WHERE ${scoped(scope)} ${acceptedOnly ? sql`AND status='accepted'` : sql``}
 ORDER BY shown_date DESC`)
  return rows.map(({ ids, ...q }): Question => ({ ...q, evidenceTranscriptIds: JSON.parse(ids) }))
}

function summary(name: string | undefined, count: number) {
  const project = name ? tr('project “{name}”', { name }) : tr('an earlier project')
  return tr('The same request came up {count} times in {project}.', { project, count })
}

// Old summaries contain UUIDs and a project may have been renamed. Use a scoped
// evidence ID for display, never the label or project ID embedded in prose.
async function visibleQuestions(tx: Query, scope: Scope, rows: Question[]) {
  const visible: Question[] = []
  for (let i = 0; i < rows.length; i += 400) {
    const batch = rows.slice(i, i + 400)
    const ids = batch.map((q) => sql`${q.evidenceTranscriptIds[0]}`)
    const projects = await tx.rows<{ source: string; name: string }>(
      sql`SELECT n.source_transcript_id AS source,p.name FROM arcadia_notes n
 JOIN projects p ON p.id=n.project_id AND p.workspace_id=n.workspace_id
 WHERE n.workspace_id=${scope.workspaceId} AND n.user_id=${scope.userId} AND p.archived_at IS NULL
 AND n.source_transcript_id IN (${sql.join(ids, sql`,`)})`
    )
    const names = new Map(projects.map((p) => [p.source, p.name]))
    for (const q of batch) {
      const name = names.get(q.evidenceTranscriptIds[0])
      if (!name) continue
      const count = /(\d+)\D*$/.exec(q.patternSummary)?.[1]
      q.patternSummary = summary(name, Number(count ?? q.evidenceTranscriptIds.length))
      visible.push(q)
    }
  }
  return visible
}

export async function questions(tx: Query, scope: Scope) {
  return visibleQuestions(tx, scope, await questionHistory(tx, scope))
}

async function approvedPatterns(tx: Query, parent: string, scope: Scope, history: Question[]) {
  const requested = new Set(
    history.flatMap((q) => (q.status === 'accepted' ? q.evidenceTranscriptIds : []))
  )
  if (!requested.size) return []
  return patterns(parent, scope, await notes(tx, scope), requested)
}

// _index.md is a derived cache only. Never inject text from a mutable file, stale
// approval or unverified transcript, even before the next Dreaming pass.
export async function context(ctx: Context, actor: Actor) {
  const scope = scopeOf(actor)
  return ctx.db.transaction(async (tx) => {
    await lock(tx, scope, false)
    const parent = await home(ctx.dataRoot, scope)
    const history = await questionHistory(tx, scope, true)
    const active = await approvedPatterns(tx, parent, scope, history)
    const content = approvedIndex(history, active)
    await saveIndex(parent, content)
    return content
  })
}

export async function decide(ctx: Context, actor: Actor, id: string, decision: 'accept' | 'dismiss') {
  const scope = scopeOf(actor)
  await ctx.security.guard(actor, {
    tier: 1,
    action: 'arcadia.' + decision,
    label: decision === 'accept' ? tr('Save as a rule') : tr('Close the morning question')
  })
  return ctx.db.transaction(async (tx) => {
    await lock(tx, scope, true)
    const history = await questionHistory(tx, scope)
    const question = history.find((q) => q.id === id)
    if (!question || !(await visibleQuestions(tx, scope, [question])).length)
      fail(404, 'question_not_found')
    if (question.status !== 'pending') fail(409, 'question_resolved')
    question.status = decision === 'accept' ? 'accepted' : 'dismissed'
    const parent = await home(ctx.dataRoot, scope)
    const active = await approvedPatterns(tx, parent, scope, history)
    if (decision === 'accept' && !active.some((p) => supports(question, p)))
      fail(409, 'evidence_changed')
    const row = await tx.one(sql`UPDATE arcadia_morning_questions SET status=${question.status}
 WHERE ${scoped(scope)} AND id=${id} AND status='pending' RETURNING id`)
    if (!row) fail(409, 'question_resolved')
    await saveIndex(parent, approvedIndex(history, active))
    return question
  })
}

const nightly = '0 3 * * *'
export async function runDreaming(ctx: Context, now: Date) {
  if (!due(nightly, now)) return false
  const date = localDay(now)
  const expires = cron(nightly, now).next().toDate().toISOString()
  // The lease and work commit together. Contenders block on the same row even
  // beyond expiry, and a failed worker leaves no committed claim.
  const created = await ctx.db.transaction(async (tx) => {
    const lease = await tx.one(sql`INSERT INTO worker_leases(name,holder,expires_at)
 VALUES('arcadia.dream',${randomUUID()},${expires})
 ON CONFLICT(name) DO UPDATE SET holder=excluded.holder,expires_at=excluded.expires_at
 WHERE worker_leases.expires_at<=${now.toISOString()} RETURNING name`)
    if (!lease) return
    const scopes = await tx.rows<Scope>(sql`SELECT m.workspace_id AS "workspaceId",m.user_id AS "userId"
 FROM workspace_members m WHERE m.role<>'guest' AND (EXISTS (SELECT 1 FROM arcadia_notes n
 WHERE n.workspace_id=m.workspace_id AND n.user_id=m.user_id) OR EXISTS (SELECT 1 FROM arcadia_morning_questions q
 WHERE q.workspace_id=m.workspace_id AND q.user_id=m.user_id)) ORDER BY m.workspace_id,m.user_id`)
    const events = []
    for (const scope of scopes) {
      await lock(tx, scope, true)
      const parent = await home(ctx.dataRoot, scope)
      const history = await questionHistory(tx, scope)
      const active = await patterns(parent, scope, await notes(tx, scope))
      await saveIndex(parent, approvedIndex(history, active))
      if (history.some((q) => q.shownDate === date)) continue
      const projects = await tx.rows<{ id: string; name: string }>(
        sql`SELECT id,name FROM projects WHERE workspace_id=${scope.workspaceId} AND archived_at IS NULL`
      )
      const names = new Map(projects.map((project) => [project.id, project.name]))
      const pattern = active.find((p) => names.has(p.projectId) && !history.some((q) => supports(q, p)))
      if (!pattern) continue
      const id = randomUUID()
      const label = summary(names.get(pattern.projectId), pattern.ids.length)
      const inserted = await tx.one(sql`INSERT INTO arcadia_morning_questions
 (id,workspace_id,user_id,pattern_summary,proposed_rule_md,evidence_transcript_ids_json,shown_date)
 VALUES(${id},${scope.workspaceId},${scope.userId},${label},${pattern.rule},${JSON.stringify(pattern.ids.slice(-3))},${date})
 ON CONFLICT(workspace_id,user_id,shown_date) DO NOTHING RETURNING id`)
      if (inserted) events.push({ scope, id })
    }
    return events
  })
  if (!created) return false
  for (const event of created)
    await ctx.security.publish(event.scope, { type: 'arcadia:question', questionId: event.id })
  return true
}
