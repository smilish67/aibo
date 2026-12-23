import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, realpath, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { Id, Label, ProjectArea } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { access, lockProject, projectRoot } from './access.ts'
import { embedded, git, HostId, machines, operator, worktreeDestination } from '../desktop/host.ts'

const root = projectRoot + '/areas'
const fields = sql`id,name,kind,folder,host,branch`
export const picked = z.strictObject({
  path: z.string().max(4096),
  signature: z.string().regex(/^[a-f0-9]{64}$/)
})
export const firstArea = z.strictObject({ host: HostId.optional(), directory: picked.optional() })
const create = firstArea.extend({
  name: Label,
  from: Id.optional(),
  branch: z
    .string()
    .trim()
    .regex(/^[\p{L}\p{N}][\p{L}\p{N}._/-]{0,119}$/u)
    .optional()
})
export async function selectedFolder(directory: z.infer<typeof picked>) {
  if (
    !embedded() ||
    !isAbsolute(directory.path) ||
    !timingSafeEqual(
      createHmac('sha256', process.env.AIBO_DESKTOP_TOKEN!)
        .update('folder\0' + directory.path)
        .digest(),
      Buffer.from(directory.signature, 'hex')
    )
  )
    fail(403, 'choose_folder')
  const path = await realpath(directory.path).catch(() => fail(422, 'folder_missing'))
  if (!(await stat(path)).isDirectory()) fail(422, 'folder_missing')
  return path
}
const plain: ProjectArea = {
  id: 'main',
  get name() {
    return tr('Main')
  },
  kind: 'managed',
  host: 'local',
  folder: null,
  branch: null
}
/** The first one is made by the app and has no name of its own. */
const read = (row: unknown) => {
  const area = ProjectArea.parse(row)
  return area.id === 'main' ? { ...area, name: plain.name } : area
}
export async function getArea(tx: Query, a: Actor, p: string, id: string) {
  const row = await tx.one(
    sql`SELECT ${fields} FROM project_areas WHERE project_id=${p} AND user_id=${a.user.id} AND id=${id}`
  )
  return row ? read(row) : undefined
}
async function insert(tx: Query, a: Actor, p: string, area: ProjectArea) {
  return tx.one(sql`INSERT INTO project_areas(project_id,user_id,id,name,kind,folder,host,branch) VALUES(
    ${p},${a.user.id},${area.id},${area.name},${area.kind},${area.folder},${area.host},${area.branch})
    ON CONFLICT DO NOTHING RETURNING id`)
}
function base(dataRoot: string, a: Actor, p: string, id: string) {
  return resolve(dataRoot, 'projects', a.user.id, p, id)
}
// A project's folder is something its owner opens in other apps, so it carries the
// project's name. An existing folder of that name is left alone.
async function claim(dataRoot: string, a: Actor, p: string, id: string, names: string[]) {
  const root = process.env.AIBO_WORK_ROOT
  if (!root || !isAbsolute(root)) {
    const path = base(dataRoot, a, p, id)
    await mkdir(path, { recursive: true, mode: 0o700 })
    return path
  }
  const name =
    names
      .join(' ')
      .normalize('NFC')
      .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[. ]+|[. ]+$/g, '')
      .slice(0, 60) || tr('Project')
  await mkdir(root, { recursive: true })
  for (let n = 1; n < 1000; n++) {
    const path = join(root, n === 1 ? name : name + ' ' + n)
    try {
      await mkdir(path)
      return path
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  fail(409, 'folder_exists')
}
const projectName = async (tx: Query, p: string) =>
  String((await tx.one(sql`SELECT name FROM projects WHERE id=${p}`))?.name ?? '')
async function validateHost(id: string, folder?: string) {
  const linux = folder && /^\\\\(?:wsl\.localhost|wsl\$)\\([^\\]+)(\\|$)/i.exec(folder)
  if (linux) id = 'wsl:' + linux[1]
  if (id !== 'local' && !(await machines()).some((row) => row.id === id)) fail(422, 'host_unavailable')
  return id
}
export async function prepareFirst(
  tx: Query,
  root: string,
  a: Actor,
  p: string,
  input?: z.infer<typeof firstArea>
) {
  if (!(await operator(tx, a))) {
    if (input?.directory || input?.host) fail(403, 'operator_only')
    return plain
  }
  const current = await getArea(tx, a, p, 'main')
  if (current) return current
  const directory = input?.directory
  const chosen = directory && (await selectedFolder(directory))
  const host = await validateHost(input?.host ?? 'local', chosen)
  const folder = chosen ?? (await claim(root, a, p, 'main', [await projectName(tx, p)]))
  const area: ProjectArea = { ...plain, folder, host, kind: directory ? 'folder' : 'managed' }
  await insert(tx, a, p, area)
  return area
}
export async function createArea(
  ctx: Context,
  a: Actor,
  p: string,
  data: unknown,
  id: string = randomUUID()
) {
  const { db, dataRoot } = ctx
  const input = create.parse(data)
  if ((input.directory && input.from) || (input.branch && !input.from)) fail(400, 'invalid_area')
  const pc = await operator(db, a)
  if (!pc && (input.from || input.directory || input.host)) fail(403, 'operator_only')
  if (pc) await prepareFirst(db, dataRoot, a, p)
  const source = input.from ? await getArea(db, a, p, input.from) : undefined
  if (input.from && !source?.folder) fail(422, 'folder_missing')
  const area: ProjectArea = {
    id,
    name: input.name,
    host: 'local',
    kind: 'managed',
    folder: null,
    branch: null
  }
  if (pc) {
    area.folder = input.directory
      ? await selectedFolder(input.directory)
      : await claim(dataRoot, a, p, id, [await projectName(db, p), input.name])
    area.host = await validateHost(source?.host ?? input.host ?? 'local', area.folder)
    if (source) {
      area.kind = 'worktree'
      area.branch = input.branch || 'aibo/' + id.slice(0, 8)
    } else if (input.directory) area.kind = 'folder'
  }
  // Reserve the name before touching Git. No user directory or branch is
  // removed in a failure path. The database rolls back a failed checkout.
  await db.transaction(async (tx) => {
    await lockProject(tx, p)
    if (input.name === plain.name || !(await insert(tx, a, p, area))) fail(409, 'area_name_taken')
    if (!area.folder) return
    if (source?.folder && area.branch) {
      try {
        await git(area.host, source.folder, ['check-ref-format', '--branch', area.branch])
        await git(area.host, source.folder, ['rev-parse', '--verify', 'HEAD'])
        const dest = await worktreeDestination(area.host, area.folder)
        await git(area.host, source.folder, ['worktree', 'add', '-b', area.branch, '--', dest, 'HEAD'])
      } catch {
        fail(422, 'worktree_failed')
      }
    }
  })
  await ctx.security.publish(
    { workspaceId: a.workspaceId, userId: a.user.id },
    { type: 'project:changed', projectId: p }
  )
  return area
}

export function installAreas(ctx: Context) {
  const { app, db, dataRoot } = ctx
  app.get(root, async (req) => {
    const { actor: a, projectId: p } = await access(ctx, req)
    const pc = await operator(db, a)
    const main = pc ? await prepareFirst(db, dataRoot, a, p) : plain
    const rows = await db.rows(sql`SELECT ${fields} FROM project_areas WHERE project_id=${p}
      AND user_id=${a.user.id} AND id<>'main' ORDER BY created_at,id`)
    return [main, ...rows.map((r) => ProjectArea.parse(pc ? r : { ...r, folder: null }))]
  })
  app.post(root, async (req) => {
    const { actor: a, projectId: p } = await access(ctx, req, tr('Create work area'))
    return createArea(ctx, a, p, req.body)
  })
  app.get(root + '/:areaId/info', async (req) => {
    const { actor: a, projectId: p } = await access(ctx, req)
    const id = z.object({ areaId: Id }).parse(req.params).areaId
    if (!(await operator(db, a))) fail(403, 'operator_only')
    const area = await getArea(db, a, p, id)
    if (!area?.folder) fail(404, 'area_not_found')
    const present = (await stat(area.folder).catch(() => null))?.isDirectory() ?? false
    const branch = present
      ? await git(area.host, area.folder, ['symbolic-ref', '--short', 'HEAD']).catch(() => null)
      : null
    return { present, branch }
  })
}
