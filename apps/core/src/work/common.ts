import { Id, type Channel, type ServerEvent } from '@aibo/protocol'
import type { FastifyRequest } from 'fastify'
import type { SQL } from 'drizzle-orm'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Context, type Actor } from '../contract.ts'
import { z } from 'zod'

export const base = '/api/workspaces/:workspaceId'
export const project = base + '/projects/:projectId'
export const channel = base + '/channels/:channelId'
export const now = () => new Date().toISOString()
export const bodyText = z
  .string()
  .trim()
  .min(1)
  .max(32768)
  .regex(/^[^\0]*$/)
export const params = (req: FastifyRequest) => z.record(z.string(), Id).parse(req.params)
export const list = (ids: string[]) =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`,`
  )
/** What somebody types to find something, word by word and without the marks around them. */
export const wordsOf = (text: string) =>
  text.match(/[\p{L}\p{N}](?:\S*[\p{L}\p{N}])?/gu) ?? [text.trim()].filter(Boolean)
export const like = (text: string) => '%' + text.replace(/[!%_]/g, '!$&') + '%'
/** Every word stands somewhere in one of these columns. Korean hangs its endings on a word, Japanese
 * and Chinese write without spaces, and a word that is still being typed has no end. So its letters
 * count wherever they are, and not only where they stand alone. */
export const holds = (columns: SQL[], words: string[]) =>
  words.length
    ? sql.join(
        words.map(
          (word) =>
            sql`(${sql.join(
              columns.map((column) => sql`lower(${column}) LIKE lower(${like(word)}) ESCAPE '!'`),
              sql` OR `
            )})`
        ),
        sql` AND `
      )
    : sql`1=1`
export const lock = (db: Query) => (db.dialect === 'pg' ? sql` FOR UPDATE` : sql.empty())
export async function actor(ctx: Context, req: FastifyRequest, projectId?: string) {
  const p = params(req)
  const a = await ctx.security.actor(
    req,
    p.workspaceId,
    req.method !== 'GET' && req.method !== 'HEAD',
    p.projectId ?? projectId
  )
  if (p.projectId ?? projectId) await checkProject(ctx.db, a, p.projectId ?? projectId!)
  return a
}
export async function checkProject(db: Query, a: Actor, id: string) {
  if (
    !(await db.one(
      sql`SELECT 1 FROM projects WHERE id=${id} AND workspace_id=${a.workspaceId} AND archived_at IS NULL`
    ))
  )
    fail(404, 'project_not_found')
}
export async function checkMembers(db: Query, a: Actor, ids: string[]) {
  const users = [...new Set(ids)]
  if (
    users.length &&
    (
      await db.rows(
        sql`SELECT user_id FROM workspace_members WHERE workspace_id=${a.workspaceId} AND user_id IN (${list(users)})`
      )
    ).length !== users.length
  )
    fail(400, 'invalid_member')
}
/** Somebody Aibo works for in a room, by its id, where others read along. Of all this person may see,
 * Aibo opens there only what everybody in that room can see. */
export type InFront = Actor & { among?: string }
export function visible(a: InFront) {
  return sql`c.workspace_id=${a.workspaceId} AND (c.kind='public' OR EXISTS (
 SELECT 1 FROM channel_members cm WHERE cm.channel_id=c.id AND cm.user_id=${a.user.id}))
 ${a.among ? sql`AND (c.kind='public' OR c.id=${a.among})` : sql.empty()}
 AND EXISTS (SELECT 1 FROM workspace_members wm WHERE wm.workspace_id=c.workspace_id AND wm.user_id=${a.user.id})
 AND (c.project_id IS NULL OR EXISTS(SELECT 1 FROM projects p WHERE p.id=c.project_id AND p.archived_at IS NULL))`
}
export const channelFields = sql`c.id,c.workspace_id AS "workspaceId",c.project_id AS "projectId",c.kind,c.name,c.topic,c.created_by AS "createdBy",c.created_at AS "createdAt"`
export async function getChannel(db: Query, a: Actor, id: string, write = false) {
  return (
    (await db.one<Channel>(
      sql`SELECT ${channelFields} FROM channels c WHERE c.id=${id} AND ${visible(a)}${write ? lock(db) : sql.empty()}`
    )) ?? fail(404, 'channel_not_found')
  )
}
export async function announce(
  ctx: Context,
  a: Actor,
  event: Extract<ServerEvent, { type: 'channel:changed' | 'channel:message' }>
) {
  const channelId = event.channelId
  // Resolve rights after commit. The security hub must also enforce the channel audience for each socket.
  if (await ctx.db.one(sql`SELECT 1 FROM channels c WHERE c.id=${channelId} AND ${visible(a)}`))
    await ctx.security.publish({ workspaceId: a.workspaceId, channelId }, event)
}
export async function existing<T>(db: Query, query: SQL): Promise<T> {
  return (await db.one<T>(query)) ?? fail(404, 'not_found')
}
