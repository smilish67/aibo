import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BrainChoice, DesktopSettings, Id, type DesktopStatus } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context, type Module } from '../contract.ts'
import { getTabs } from '../desk/tabs.ts'
import { getArea, picked, selectedFolder } from '../desk/areas.ts'
import { importPiper, installEngine, piperStatus, scanPiper } from './piper.ts'
import { embedded, HostId, machines, operator, terminal, type Machine } from './host.ts'
import { installFolderPages } from './folder-pages.ts'
import { source } from './source.ts'
import { installPhone } from './phone.ts'
import { installWorkSessions, workSessions } from './work-sessions.ts'
import { servers } from './servers.ts'
import { access as projectAccess, projectRoot } from '../desk/access.ts'
import { AgentName, checkBrain, engineOf } from '../agents/choice.ts'
import { missingRuntime } from '../characters/studio-assets.ts'
import { lifeOf } from '../life.ts'
import { forgetModels, modelsOf } from './models.ts'
import { choose, connectFound, load, settings } from './settings.ts'

const api = '/api/workspaces/:workspaceId/desktop'

export async function localVoice(ctx: Context, a: Actor) {
  if (!embedded()) return process.env.VOICE_URL
  if (!(await operator(ctx.db, a))) return
  const port = (await load(ctx, a))?.common.voicePort
  return port ? 'http://127.0.0.1:' + port : undefined
}
export const installDesktop: Module = async (ctx) => {
  if (!embedded()) return
  const { app, db } = ctx
  const life = lifeOf(ctx)!
  async function auth(req: FastifyRequest) {
    const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, true)
    if (!(await operator(db, actor))) fail(403, 'operator_only')
    return actor
  }
  async function info(a: Actor, hosts: Machine[]): Promise<DesktopStatus> {
    const { current, stored, name } = await settings(ctx, a, hosts)
    const runtime = !(await missingRuntime(join(ctx.dataRoot, 'characters'))).length
    return { settings: current, configured: !!stored, character: name, machines: hosts, runtime }
  }
  app.get(api, async (req) => {
    const a = await auth(req)
    const { refresh } = z.object({ refresh: z.literal('1').optional() }).parse(req.query)
    if (refresh) forgetModels(ctx)
    const hosts = await machines(!!refresh)
    await connectFound(ctx, a, hosts)
    return info(a, hosts)
  })
  app.get(api + '/voices', async (req) => {
    await auth(req)
    return piperStatus(ctx.dataRoot)
  })
  app.post(api + '/voices/setup', async (req) => {
    await auth(req)
    z.strictObject({}).parse(req.body)
    await installEngine(ctx.dataRoot, life)
    return piperStatus(ctx.dataRoot)
  })
  app.post(api + '/voices/inspect', async (req) => {
    await auth(req)
    return scanPiper(await selectedFolder(picked.parse(req.body)))
  })
  app.post(api + '/voices/import', async (req) => {
    await auth(req)
    const { directory, name } = z
      .strictObject({ directory: picked, name: z.string().max(110) })
      .parse(req.body)
    return importPiper(ctx.dataRoot, await selectedFolder(directory), name, life)
  })
  const checkChoice = BrainChoice.extend({ host: HostId, agent: AgentName })
  let checking: AbortController | undefined
  app.post(api + '/brain/check', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    await auth(req)
    const brain = checkChoice.parse(req.body)
    // Only the choice made last is of interest.
    checking?.abort()
    const cancelled = (checking = new AbortController())
    const cancel = () => cancelled.abort()
    reply.raw.once('close', cancel)
    try {
      const agent = (await machines()).find((h) => h.id === brain.host)
      if (!agent?.agents.includes(brain.agent)) return { status: 'missing_tool' }
      const status = await checkBrain(
        engineOf(ctx.dataRoot, brain)!,
        AbortSignal.any([life, cancelled.signal])
      )
      return { status }
    } finally {
      reply.raw.off('close', cancel)
      if (checking === cancelled) checking = undefined
    }
  })
  app.get(api + '/models', async (req) => {
    await auth(req)
    const { host, agent } = z.object({ host: HostId, agent: AgentName.default('agy') }).parse(req.query)
    const hosts = await machines()
    if (!hosts.some((m) => m.id === host && m.agents.includes(agent))) fail(422, 'missing_tool')
    return modelsOf(ctx, agent, host).catch(() => fail(503, 'catalog_unavailable'))
  })
  app.put(api, async (req) => {
    const a = await auth(req)
    const { settings: next, character } = z
      .strictObject({ settings: DesktopSettings, character: z.string().min(1).max(64) })
      .parse(req.body)
    if (next.voicePort === 4317 || next.voicePort === Number(process.env.PORT)) fail(422, 'invalid_port')
    const hosts = await machines()
    const { current: before } = await settings(ctx, a, hosts)
    // Only what changed is looked at. An agent that is gone, or a list of models that is slow, must not
    // keep anybody from hiding the character.
    const choices = [
      [next.brain, before.brain],
      [
        { ...next.session, host: next.preferredHost },
        { ...before.session, host: before.preferredHost }
      ]
    ] as const
    await Promise.all(
      choices.map(async ([choice, previous]) => {
        if (isDeepStrictEqual(choice, previous)) return
        const { host, agent, model } = choice
        const machine = hosts.find((m) => m.id === host)
        if (!machine) fail(422, 'host_unavailable')
        if (agent === 'off' || agent === 'shell') return
        if (!machine.agents.includes(agent)) fail(422, 'missing_tool')
        const listed = AgentName.safeParse(agent).data
        if (!listed || !model) return
        // The list is authoritative where there is one. Without it any name may be right.
        const list = await modelsOf(ctx, listed, host, 60_000).catch(() => null)
        if (list?.length && !list.some((entry) => entry.id === model)) fail(422, 'unavailable_model')
      })
    )
    await choose(ctx, a, next, character)
    return info(a, hosts)
  })
  // Development servers that are running right now, for the browser's start page.
  app.get(projectRoot + '/servers', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { actor } = await projectAccess(ctx, req)
    if (!(await operator(db, actor))) return []
    return servers(process.env.PORT)
  })
  app.get(projectRoot + '/source', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { actor, projectId } = await projectAccess(ctx, req)
    if (!(await operator(db, actor))) fail(403, 'operator_only')
    const { path, version } = z
      .object({ path: z.string().min(1).max(4000), version: z.string().max(80).optional() })
      .parse(req.query)
    const area = await getArea(db, actor, projectId, actor.areaId ?? 'main')
    if (!area?.folder) fail(404, 'area_not_found')
    return source(area.host, area.folder, path, version)
  })
  // Main asks for the saved tab, using the authenticated window's session.
  // Returning a launch descriptor never starts a process. The only PTY start
  // path is the isolated native handler for an explicit tab action.
  app.get('/api/desktop/terminal/:project/:area/:tab', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const { project, area, tab } = z.object({ project: Id, area: Id, tab: Id }).parse(req.params)
    const row = await db.one<{ workspace_id: string }>(
      sql`SELECT workspace_id FROM projects WHERE id=${project} AND archived_at IS NULL`
    )
    if (!row) fail(404, 'project_not_found')
    const actor = await ctx.security.actor(req, row.workspace_id, true, project)
    if (!(await operator(db, actor))) fail(403, 'operator_only')
    const areaRow = await getArea(db, actor, project, area)
    if (!areaRow?.folder) fail(404, 'area_not_found')
    const saved = (await getTabs(db, { ...actor, areaId: area }, project)).tabs.find(
      (t) => t.id === tab && t.kind === 'terminal'
    )
    const work = workSessions(ctx)
    if (work) return work.describe({ ...actor, areaId: area }, project, tab, saved)
    if (!saved) fail(404, 'unknown_tab')
    return terminal(areaRow.host, areaRow.folder, saved.launch ?? { agent: 'shell' })
  })
  await installPhone(ctx)
  await installWorkSessions(ctx)
  await installFolderPages(ctx)
}
