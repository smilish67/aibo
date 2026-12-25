import { randomUUID } from 'node:crypto'
import { Label, Color, Id, type IssueState } from '@aibo/protocol'
import { z } from 'zod'
import { everyWay, tr, word } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { type Context, fail } from '../contract.ts'
import { lockProject, trashCatalog } from './plane-trash.ts'
import { actor, base, checkMembers, existing, lock, params, project } from './common.ts'

const defaults = [
  ['backlog', word('Backlog'), '#969ba8'],
  ['unstarted', word('To do'), '#b9bed0'],
  ['started', word('In progress'), '#ebba61'],
  ['completed', word('Done'), '#64c69b'],
  ['cancelled', word('Cancelled§status'), '#b58b97']
] as const
/** Aibo has done it, and somebody has to look at it before it is over. It is the last of what is
 * going on, so whatever counts what is done or open needs to know nothing of it. */
const review = ['started', word('Please check'), '#a78bfa'] as const
/** They are stored by name. Whoever did not rename one reads it in their own language. */
export function stateName(name: string) {
  const own = [...defaults, review].find(([, first]) => everyWay(first).includes(name))
  return own ? tr(own[1]) : name
}
export const forReview = (state: Pick<IssueState, 'name'>) => stateName(state.name) === tr(review[1])
export async function states(tx: Query, projectId: string) {
  const read = async () => {
    const rows = await tx.rows<IssueState>(
      sql`SELECT id,project_id AS "projectId",name,state_group AS "stateGroup",color,position FROM issue_states WHERE project_id=${projectId} ORDER BY position,id`
    )
    return rows.map((row) => ({ ...row, name: stateName(row.name) }))
  }
  const rows = await read()
  const missing = defaults.flatMap(([group, name, color], index) =>
    rows.some((s) => s.stateGroup === group)
      ? []
      : [sql`(${randomUUID()},${projectId},${tr(name)},${group},${color},${index})`]
  )
  if (!missing.length && rows.some(forReview)) return rows
  if (missing.length)
    await tx.rows(
      sql`INSERT INTO issue_states(id,project_id,name,state_group,color,position) VALUES ${sql.join(missing, sql`,`)} ON CONFLICT(project_id,name) DO NOTHING`
    )
  // Projects from before it was there get it as well, right after what is in progress.
  const [group, name, color] = review
  const added = await tx.one<{ id: string; position: number }>(
    sql`INSERT INTO issue_states(id,project_id,name,state_group,color,position)
      SELECT ${randomUUID()},${projectId},${tr(name)},${group},${color},max(position)+1
      FROM issue_states WHERE project_id=${projectId} AND state_group=${group}
      ON CONFLICT(project_id,name) DO NOTHING RETURNING id,position`
  )
  if (added)
    await tx.rows(sql`UPDATE issue_states SET position=position+1
      WHERE project_id=${projectId} AND position>=${added.position} AND id<>${added.id}`)
  return read()
}
const date = z.iso.date().nullable()
const definitions = {
  cycles: {
    schema: z.strictObject({
      name: Label,
      startDate: date.default(null),
      endDate: date.default(null),
      status: Label.default('planned')
    }),
    fields: { name: 'name', startDate: 'start_date', endDate: 'end_date', status: 'status' }
  },
  modules: {
    schema: z.strictObject({
      name: Label,
      description: z.string().max(10000).default(''),
      leadId: Id.nullable().default(null)
    }),
    fields: { name: 'name', description: 'description', leadId: 'lead_id' }
  },
  labels: {
    schema: z.strictObject({ name: Label, color: Color }),
    fields: { name: 'name', color: 'color' }
  }
}
export function catalog(ctx: Context) {
  const { app, db } = ctx
  app.get(base + '/work-members', async (req) => {
    const a = await actor(ctx, req)
    return db.rows(
      sql`SELECT u.id,u.name FROM users u JOIN workspace_members w ON w.user_id=u.id WHERE w.workspace_id=${a.workspaceId} ORDER BY u.name,u.id`
    )
  })
  app.get(project + '/states', async (req) => {
    await actor(ctx, req)
    return db.transaction((tx) => states(tx, params(req).projectId))
  })
  for (const [table, { fields, schema }] of Object.entries(definitions)) {
    const path = project + '/' + table
    const name = sql.identifier(table)
    const columns = Object.entries(fields)
    const select = sql`id,project_id AS "projectId",${sql.join(
      columns.map(([key, col]) => sql`${sql.identifier(col)} AS ${sql.identifier(key)}`),
      sql`,`
    )}`
    const scope = (projectId: string, id: string) => sql`project_id=${projectId} AND id=${id}`
    app.get(path, async (req) => {
      await actor(ctx, req)
      return db.rows(
        sql`SELECT ${select} FROM ${name} WHERE project_id=${params(req).projectId} ORDER BY name,id`
      )
    })
    app.get(path + '/:id', async (req) => {
      await actor(ctx, req)
      const { projectId, id } = params(req)
      return existing(db, sql`SELECT ${select} FROM ${name} WHERE ${scope(projectId, id)}`)
    })
    for (const method of ['POST', 'PATCH'] as const) {
      app.route({
        method,
        url: method === 'POST' ? path : path + '/:id',
        async handler(req) {
          const a = await actor(ctx, req)
          const { projectId, id } = params(req)
          const input = z.record(z.string(), z.unknown()).parse(req.body)
          return db.transaction(async (tx) => {
            await lockProject(tx, a, projectId)
            const old = id
              ? await existing<Record<string, unknown>>(
                  tx,
                  sql`SELECT ${select} FROM ${name} WHERE ${scope(projectId, id)}${lock(tx)}`
                )
              : {}
            const data: Record<string, string | null> = schema.parse({
              ...Object.fromEntries(
                columns.filter(([key]) => key in old).map(([key]) => [key, old[key]])
              ),
              ...input
            })
            if (data.startDate && data.endDate && data.startDate > data.endDate)
              fail(400, 'invalid_range')
            if (data.leadId) await checkMembers(tx, a, [data.leadId])
            if (
              table === 'labels' &&
              (await tx.one(
                sql`SELECT 1 FROM labels WHERE project_id=${projectId} AND name=${data.name} AND id<>${id ?? ''}`
              ))
            )
              fail(409, 'duplicate_label')
            if (id)
              return tx.one(
                sql`UPDATE ${name} SET ${sql.join(
                  columns.map(([key, col]) => sql`${sql.identifier(col)}=${data[key]}`),
                  sql`,`
                )} WHERE ${scope(projectId, id)} RETURNING ${select}`
              )
            return (
              (await tx.one(
                sql`INSERT INTO ${name}(id,project_id,${sql.join(
                  columns.map(([, col]) => sql.identifier(col)),
                  sql`,`
                )}) VALUES (${randomUUID()},${projectId},${sql.join(
                  columns.map(([key]) => sql`${data[key]}`),
                  sql`,`
                )}) ON CONFLICT DO NOTHING RETURNING ${select}`
              )) ?? fail(409, 'duplicate_label')
            )
          })
        }
      })
    }
    app.delete(path + '/:id', async (req) => {
      const a = await actor(ctx, req)
      const { projectId, id } = params(req)
      z.strictObject({}).parse(req.query)
      return trashCatalog(ctx, a, projectId, table as keyof typeof definitions, id)
    })
  }
}
