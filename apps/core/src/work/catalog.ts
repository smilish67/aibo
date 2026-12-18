import { randomUUID } from 'node:crypto'
import { Label, Color, Id, type IssueState } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { type Context, fail } from '../contract.ts'
import { approveDeletion } from './plane-approval.ts'
import { actor, base, checkMembers, existing, lock, params, project } from './common.ts'

const defaults = [
  ['backlog', '백로그', '#969ba8'],
  ['unstarted', '예정', '#b9bed0'],
  ['started', '진행 중', '#ebba61'],
  ['completed', '완료', '#64c69b'],
  ['cancelled', '취소', '#b58b97']
] as const
export async function states(tx: Query, projectId: string) {
  const read = () =>
    tx.rows<IssueState>(
      sql`SELECT id,project_id AS "projectId",name,state_group AS "stateGroup",color,position FROM issue_states WHERE project_id=${projectId} ORDER BY position,id`
    )
  const rows = await read()
  const missing = defaults.flatMap(([group, name, color], index) =>
    rows.some((s) => s.stateGroup === group)
      ? []
      : [sql`(${randomUUID()},${projectId},${name},${group},${color},${index})`]
  )
  if (!missing.length) return rows
  await tx.rows(
    sql`INSERT INTO issue_states(id,project_id,name,state_group,color,position) VALUES ${sql.join(missing, sql`,`)} ON CONFLICT(project_id,name) DO NOTHING`
  )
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
      const target = await existing<{ name: string }>(
        db,
        sql`SELECT name FROM ${name} WHERE ${scope(projectId, id)}`
      )
      const kind = table === 'labels' ? '라벨' : table === 'cycles' ? '사이클' : '모듈'
      await approveDeletion(ctx, req, a, projectId, table, id, kind + ' 영구 삭제 · ' + target.name)
      return db.transaction(async (tx) => {
        await existing(tx, sql`SELECT id FROM ${name} WHERE ${scope(projectId, id)}${lock(tx)}`)
        if (table !== 'labels') {
          const col = sql.identifier(table === 'cycles' ? 'cycle_id' : 'module_id')
          await tx.rows(
            sql`UPDATE issues SET ${col}=NULL WHERE project_id=${projectId} AND ${col}=${id}`
          )
        }
        return tx.one(sql`DELETE FROM ${name} WHERE ${scope(projectId, id)} RETURNING id`)
      })
    })
  }
}
