import { join } from 'node:path'
import { access as readable } from 'node:fs/promises'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { BrainChoice, DesktopSettings, Id, type DesktopStatus } from '@aibo/protocol'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context, type Module } from '../contract.ts'
import { getTabs } from '../desk/tabs.ts'
import { getArea, picked, selectedFolder } from '../desk/areas.ts'
import { importPiper, installEngine, piperStatus, scanPiper } from './piper.ts'
import { embedded, HostId, machines, operator, terminal, type Machine } from './host.ts'
import { source } from './source.ts'
import { installPhone } from './phone.ts'
import { installWorkSessions, workSessions } from './work-sessions.ts'
import { servers } from './servers.ts'
import { access as projectAccess, projectRoot } from '../desk/access.ts'
import { AgentName, catalog, checkBrain, engineOf } from '../agents/choice.ts'
import { lifeOf } from '../life.ts'
import { agentSettings, load, settings } from './settings.ts'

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
  // A successful catalog is authoritative for this agent on this host. Keep manual IDs
  // available when the CLI has no catalog. Cache the promise, so a delayed
  // older response cannot overwrite a newer refresh.
  const catalogs = new Map<string, { at: number; reading: ReturnType<typeof catalog> }>()
  function models(agent: z.output<typeof AgentName>, host: string, refresh = false) {
    const key = agent + ' ' + host
    const previous = catalogs.get(key)
    if (!refresh && previous && Date.now() - previous.at < 60000) return previous.reading
    const reading = catalog({ agent, host, data: ctx.dataRoot }, life)
    catalogs.set(key, { at: Date.now(), reading })
    return reading
  }
  async function info(a: Actor, hosts: Machine[]): Promise<DesktopStatus> {
    const { current, stored, name } = await settings(ctx, a, hosts)
    const runtime = await Promise.all(
      ['pixi.min.js', 'live2dcubismcore.min.js', 'pixi-live2d-display-cubism4.min.js'].map((file) =>
        readable(join(ctx.dataRoot, 'characters', 'runtime', file))
      )
    ).then(
      () => true,
      () => false
    )
    return { settings: current, configured: !!stored, character: name, machines: hosts, runtime }
  }
  app.get(api, async (req) => {
    const a = await auth(req)
    const { refresh } = z.object({ refresh: z.literal('1').optional() }).parse(req.query)
    if (refresh) catalogs.clear()
    return info(a, await machines(!!refresh))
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
  let checking = false
  app.post(api + '/brain/check', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    await auth(req)
    const brain = checkChoice.parse(req.body)
    if (checking) return { status: 'busy' }
    checking = true
    const cancelled = new AbortController()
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
      checking = false
    }
  })
  app.get(api + '/models', async (req) => {
    await auth(req)
    const { host, agent } = z.object({ host: HostId, agent: AgentName.default('agy') }).parse(req.query)
    const hosts = await machines()
    if (!hosts.some((m) => m.id === host && m.agents.includes(agent))) fail(422, 'missing_tool')
    return models(agent, host, true).catch(() => fail(503, 'catalog_unavailable'))
  })
  app.put(api, async (req) => {
    const a = await auth(req)
    const { settings: next, character } = z
      .strictObject({ settings: DesktopSettings, character: z.string().min(1).max(64) })
      .parse(req.body)
    const hosts = await machines()
    const host = hosts.find((m) => m.id === next.preferredHost)
    const { brain, session } = next
    if (
      !host ||
      !hosts.some(
        (m) => m.id === brain.host && (brain.agent === 'off' || m.agents.includes(brain.agent))
      )
    )
      fail(422, 'host_unavailable')
    if (session.agent !== 'shell' && !host.agents.includes(session.agent)) fail(422, 'missing_tool')
    if (next.voicePort === 4317 || next.voicePort === Number(process.env.PORT)) fail(422, 'invalid_port')
    // A slow or changed catalog must not block an unrelated voice or appearance setting.
    const { current: before } = await settings(ctx, a, hosts)
    await Promise.all(
      (
        [
          [brain.host, brain, before.brain.host, before.brain],
          [host.id, session, before.preferredHost, before.session]
        ] as const
      ).map(async ([id, choice, oldHost, previous]) => {
        const agent = AgentName.safeParse(choice.agent).data
        if (!agent || !choice.model) return
        if (id === oldHost && choice.agent === previous.agent && choice.model === previous.model) return
        const list = await models(agent, id).catch(() => null)
        if (list?.length && !list.some((entry) => entry.id === choice.model))
          fail(422, 'unavailable_model')
      })
    )
    const { stored, current, name } = await settings(ctx, a, hosts)
    if (name !== character) fail(409, 'character_changed')
    const value = agentSettings.parse({
      common: { ...next, brain: stored?.common.brain ?? current.brain },
      profiles: { ...stored?.profiles, [name]: next.brain }
    })
    await db.rows(sql`INSERT INTO desktop_preferences(workspace_id,user_id,value_json)
      VALUES(${a.workspaceId},${a.user.id},${JSON.stringify(value)})
      ON CONFLICT(workspace_id,user_id) DO UPDATE SET value_json=excluded.value_json`)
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
}
