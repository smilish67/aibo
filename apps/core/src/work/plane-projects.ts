import { randomUUID } from 'node:crypto'
import { Id, Label, Issue } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { type Context, fail } from '../contract.ts'
import { actor, base, existing, lock, params, project } from './common.ts'
import { changed, createIssue, input } from './issues.ts'
import { lockProject } from './plane-trash.ts'
import { states } from './catalog.ts'

const flag = z.union([z.literal(0), z.literal(1)])
const settings = z.strictObject({
  intake: flag,
  cycles: flag,
  modules: flag,
  views: flag,
  timezone: z
    .string()
    .max(64)
    .refine((timeZone) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone })
        return true
      } catch {
        return false
      }
    })
})
const defaults = { intake: 0, cycles: 1, modules: 1, views: 1, timezone: 'Asia/Seoul' }
async function features(db: Query, p: string) {
  return (
    (await db.one<typeof defaults>(
      sql`SELECT intake,cycles,modules,views,timezone FROM issue_settings WHERE project_id=${p}`
    )) ?? defaults
  )
}
const groups = ['', 'state', 'priority', 'assignee', 'reporter', 'label', 'cycle', 'module'] as const
const property = z.enum([
  ...groups.slice(1),
  'key',
  'startDate',
  'dueDate',
  'updatedAt',
  'createdAt',
  'parent'
])
const view = z.strictObject({
  name: Label,
  locked: z.boolean(),
  config: z
    .strictObject({
      layout: z.enum(['list', 'kanban', 'sheet', 'calendar', 'gantt']),
      group: z.enum(groups),
      subGroup: z.enum(groups),
      order: z.enum([
        'sortOrder',
        'priority',
        'state',
        'title',
        'createdAt',
        'updatedAt',
        'dueDate',
        'startDate',
        'sequenceId'
      ]),
      desc: z.boolean(),
      empty: z.boolean(),
      properties: z.array(property).max(20),
      filters: z.partialRecord(
        z.enum([...groups.slice(1), 'due', 'subscription', 'archive', 'q']),
        z.string().max(255)
      )
    })
    .refine((v) => !v.subGroup || v.subGroup !== v.group)
})
const intakeAction = () =>
  z.discriminatedUnion('action', [
    z.strictObject({ action: z.literal('accept'), issue: input }),
    z.strictObject({ action: z.literal('decline') }),
    z.strictObject({ action: z.literal('snooze'), until: z.iso.date().nullable() }),
    z.strictObject({ action: z.literal('duplicate'), issueId: Id })
  ])
type Ticket = {
  id: string
  title: string
  descriptionMd: string
  authorId: string
  status: string
  snoozedUntil: string | null
  issueId: string | null
}
const tickets = sql`id,title,description_md AS "descriptionMd",author_id AS "authorId",status,snoozed_until AS "snoozedUntil",issue_id AS "issueId",created_at AS "createdAt"`
function today(timeZone: string) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone }).format(new Date())
}

export function planeProjects(ctx: Context) {
  const { db, app } = ctx
  // Catalog travels separately from the issue stream. No per-card requests.
  app.get(base + '/issue-catalog', async (req) => {
    const { projectId } = z.object({ projectId: Id.optional() }).parse(req.query)
    const a = await actor(ctx, req, projectId)
    const projects = await db.rows<{ id: string; name: string; keyPrefix: string }>(
      sql`SELECT id,name,key_prefix AS "keyPrefix" FROM projects WHERE workspace_id=${a.workspaceId} AND archived_at IS NULL ORDER BY name,id`
    )
    const libraries = await Promise.all(
      projects
        .filter((p) => !projectId || p.id === projectId)
        .map(async ({ id }) => {
          const config = await features(db, id)
          const views = config.views
            ? await db.rows<{
                id: string
                name: string
                ownerId: string
                locked: number
                config: string
              }>(
                sql`SELECT id,name,owner_id AS "ownerId",locked,config_json AS config FROM issue_views WHERE project_id=${id} ORDER BY name,id`
              )
            : []
          return {
            id,
            settings: config,
            views: views.map((v) => ({ ...v, locked: !!v.locked, config: JSON.parse(v.config) })),
            states: await db.transaction((tx) => states(tx, id)),
            labels: await db.rows(
              sql`SELECT id,name,color FROM labels WHERE project_id=${id} ORDER BY name`
            ),
            cycles: await db.rows(
              sql`SELECT id,name,status,start_date AS "startDate",end_date AS "endDate" FROM cycles WHERE project_id=${id} ORDER BY name`
            ),
            modules: await db.rows(
              sql`SELECT id,name,description,lead_id AS "leadId" FROM modules WHERE project_id=${id} ORDER BY name`
            )
          }
        })
    )
    const people = await db.rows(
      sql`SELECT u.id,u.name FROM users u JOIN workspace_members w ON w.user_id=u.id WHERE w.workspace_id=${a.workspaceId} ORDER BY u.name,u.id`
    )
    return { deviceId: a.deviceId, role: a.role, userId: a.user.id, projects, libraries, people }
  })
  app.put(project + '/issue-settings', async (req) => {
    const a = await actor(ctx, req)
    if (a.role !== 'owner') fail(403, 'owner_only')
    const p = params(req).projectId,
      x = settings.parse(req.body)
    await db.rows(sql`INSERT INTO issue_settings(project_id,intake,cycles,modules,views,timezone) VALUES(${p},${x.intake},${x.cycles},${x.modules},${x.views},${x.timezone})
     ON CONFLICT(project_id) DO UPDATE SET intake=excluded.intake,cycles=excluded.cycles,modules=excluded.modules,views=excluded.views,timezone=excluded.timezone`)
    return x
  })
  for (const method of ['POST', 'PATCH'] as const)
    app.route({
      method,
      url: project + '/issue-views' + (method === 'POST' ? '' : '/:id'),
      async handler(req) {
        const a = await actor(ctx, req)
        const { id, projectId: p } = params(req)
        const data = view.parse(req.body)
        const config = JSON.stringify(data.config)
        if (!(await features(db, p)).views) fail(409, 'views_disabled')
        if (id)
          return (
            (await db.one(
              sql`UPDATE issue_views SET name=${data.name},locked=${Number(data.locked)},config_json=${config} WHERE id=${id} AND project_id=${p} AND owner_id=${a.user.id} AND locked=0 RETURNING id`
            )) ?? fail(403, 'view_read_only')
          )
        return db.one(
          sql`INSERT INTO issue_views(id,project_id,owner_id,name,config_json,locked) VALUES(${randomUUID()},${p},${a.user.id},${data.name},${config},${Number(data.locked)}) RETURNING id`
        )
      }
    })
  app.patch(project + '/issue-views/:id/unlock', async (req) => {
    const a = await actor(ctx, req),
      { id, projectId } = params(req)
    return (
      (await db.one(
        sql`UPDATE issue_views SET locked=0 WHERE id=${id} AND project_id=${projectId} AND owner_id=${a.user.id} RETURNING id`
      )) ?? fail(403, 'view_read_only')
    )
  })
  const intake = project + '/issue-intake'
  app.get(intake, async (req) => {
    await actor(ctx, req)
    const p = params(req).projectId,
      config = await features(db, p)
    if (!config.intake) fail(409, 'intake_disabled')
    const rows = await db.rows<Ticket>(
      sql`SELECT ${tickets} FROM issue_intake WHERE project_id=${p} ORDER BY created_at DESC,id`
    )
    const hidden = new Set(
      (
        await db.rows<{ id: string }>(
          sql`SELECT target_id AS id FROM work_trash WHERE project_id=${p} AND kind='issues'`
        )
      ).map((row) => row.id)
    )
    for (const row of rows) if (row.issueId && hidden.has(row.issueId)) row.issueId = null
    const date = today(config.timezone)
    return rows.map((r) => (r.snoozedUntil && r.snoozedUntil <= date ? { ...r, snoozedUntil: null } : r))
  })
  app.post(intake, async (req) => {
    const a = await actor(ctx, req),
      p = params(req).projectId
    if (!(await features(db, p)).intake) fail(409, 'intake_disabled')
    const { title, descriptionMd } = z
      .strictObject({ title: Issue.shape.title, descriptionMd: z.string().max(100000).default('') })
      .parse(req.body)
    return db.one(
      sql`INSERT INTO issue_intake(id,project_id,author_id,title,description_md,status) VALUES(${randomUUID()},${p},${a.user.id},${title},${descriptionMd},'pending') RETURNING ${tickets}`
    )
  })
  app.patch(intake + '/:id', async (req) => {
    const a = await actor(ctx, req),
      { projectId: p, id } = params(req)
    if (a.role !== 'owner') fail(403, 'owner_only')
    const data = intakeAction().parse(req.body)
    const result = await db.transaction(async (tx) => {
      await lockProject(tx, a, p)
      const config = await features(tx, p)
      if (!config.intake) fail(409, 'intake_disabled')
      const row = await existing<Ticket>(
        tx,
        sql`SELECT ${tickets} FROM issue_intake WHERE project_id=${p} AND id=${id}${lock(tx)}`
      )
      if (row.status !== 'pending') fail(409, 'already_reviewed')
      const until = data.action === 'snooze' ? data.until : null
      if (until && until <= today(config.timezone)) fail(400, 'invalid_range')
      if (data.action === 'duplicate')
        await existing(
          tx,
          sql`SELECT id FROM active_issues WHERE id=${data.issueId} AND project_id=${p}`
        )
      const issue = data.action === 'accept' ? await createIssue(tx, a, p, data.issue) : undefined
      const issueId = data.action === 'duplicate' ? data.issueId : (issue?.id ?? null)
      const status = data.action === 'snooze' ? 'pending' : data.action
      const ticket = await tx.one(
        sql`UPDATE issue_intake SET status=${status},issue_id=${issueId},snoozed_until=${until} WHERE id=${id} RETURNING ${tickets}`
      )
      return { ticket, issue }
    })
    if (result.issue) await changed(ctx, a, result.issue)
    return result
  })
}
