import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { TabSpace, type Tab } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { lockProject } from '../desk/access.ts'
import { getArea } from '../desk/areas.ts'
import { getTabs, saveTabs } from '../desk/tabs.ts'
import { embedded, operator } from '../desktop/host.ts'

/** The tab that now shows a terminal, or why there is none. The reason is for the agent, who tells
 * the person in their own words. */
type Opened = { tabId: string; startShell: boolean } | { refused: string }
/** Brings the one terminal of the project to the front, or makes one. */
export type OpenTerminal = (a: Actor, p: string, signal?: AbortSignal) => Promise<Opened>
type Pair = {
  current(): boolean
  list(): Promise<string[]>
  create(): Promise<string>
  verify(id: string): Promise<void>
}
const refuse = (text: string) => ({ refused: text })
const stale = () => refuse('The terminal changed or ended meanwhile. Try once more.')
const full = () => refuse('There is no room for more tabs. The user has to close one they do not use.')
const localShell = (t: Tab) =>
  t.kind === 'terminal' &&
  !t.anchorId &&
  !t.resourceId &&
  t.launch?.agent === 'shell' &&
  z.uuid().safeParse(t.id).success

// A guard records the action. Check the live owner, device and archive state
// again after external I/O, including inside the tab transaction.
async function authorize(db: Query, a: Actor, p: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (a.role !== 'owner') fail(403, 'owner_only')
  const row = await db.one(sql`SELECT p.id FROM projects p
    JOIN workspace_members wm ON wm.workspace_id=p.workspace_id
    JOIN auth_sessions s ON s.user_id=wm.user_id
    WHERE p.workspace_id=${a.workspaceId} AND p.id=${p} AND p.archived_at IS NULL
    AND wm.user_id=${a.user.id} AND wm.role='owner' AND s.device_id=${a.deviceId}
    AND s.expires_at>${new Date().toISOString()}`)
  if (!row) fail(403, 'terminal_access_denied')
}

async function localFolder(db: Query, a: Actor, p: string) {
  if (!(await operator(db, a))) fail(403, 'operator_only')
  const area = await getArea(db, a, p, a.areaId ?? 'main')
  const folder = area?.folder
  if (
    !folder ||
    area.host !== 'local' ||
    !isAbsolute(folder) ||
    (process.platform === 'win32' && folder.startsWith('\\\\'))
  )
    return
  if (
    (await realpath(folder).catch(() => null)) !== folder ||
    !(await stat(folder).catch(() => null))?.isDirectory()
  )
    return
  return folder
}

export function installTerminal(
  ctx: Context,
  paired: (a: Actor, p: string) => Pair | undefined
): OpenTerminal {
  const { db, security } = ctx
  const pending = new Set<string>()
  async function run(a: Actor, p: string, signal?: AbortSignal): Promise<Opened> {
    await authorize(db, a, p, signal)
    const local = embedded()
    const folder = local ? await localFolder(db, a, p) : undefined
    if (local && !folder)
      return refuse("This work area has no folder on this PC, or it can't be opened.")
    if (!local && a.areaId && a.areaId !== 'main')
      return refuse('The connected Orca works only in the main work area.')
    const peer = local ? undefined : paired(a, p)
    if (!local && !peer) return refuse('No Orca is connected to this project.')
    async function check(tx: Query) {
      await authorize(tx, a, p, signal)
      if (
        local !== embedded() ||
        (peer && !peer.current()) ||
        (local && (await localFolder(tx, a, p)) !== folder)
      )
        fail(409, 'terminal_target_changed')
      signal?.throwIfAborted()
    }
    await security.guard(a, {
      tier: 0,
      action: 'terminal.status',
      projectId: p,
      label: tr('Check work areas and terminals')
    })
    await check(db)
    const space = await getTabs(db, a, p)
    const ids = peer ? await peer.list() : space.tabs.filter(localShell).map((t) => t.id)
    if (ids.length > 1) return refuse('There are several terminals.')
    const [selected] = ids
    const match = (tab: Tab) =>
      selected &&
      (peer
        ? tab.kind === 'terminal' && !tab.anchorId && !tab.launch && tab.resourceId === selected
        : localShell(tab) && tab.id === selected)
    if (!space.tabs.some(match) && space.tabs.length >= 128) return full()
    await check(db)
    await security.guard(a, {
      tier: 1,
      action: selected ? 'terminal.open' : 'terminal.create',
      projectId: p,
      label: selected ? tr('Choose a terminal tab') : tr('Open a new terminal'),
      payload: { areaId: a.areaId ?? 'main', id: selected ?? null }
    })
    await check(db)
    if (peer && selected) await peer.verify(selected)
    const session = peer ? (selected ?? (await peer.create())) : undefined
    return db.transaction(async (tx) => {
      await lockProject(tx, p)
      await check(tx)
      const next = await getTabs(tx, a, p)
      const existing = next.tabs.find(match)
      if (!peer && selected && !existing) return stale()
      if (!existing && next.tabs.length >= 128)
        return session && !selected
          ? refuse(
              'The Orca session was made, but there is no room for its tab. The user has to close one and choose the session from the list.'
            )
          : full()
      const tabId = existing?.id ?? randomUUID()
      if (!existing)
        next.tabs.push({
          id: tabId,
          kind: 'terminal',
          title: tr('Terminal'),
          ...(session ? { resourceId: session } : { launch: { agent: 'shell' as const } })
        })
      next.activeTabId = tabId
      await saveTabs(tx, a, p, TabSpace.parse(next))
      await check(tx)
      // A shell that was just made on this PC still has to be started.
      return { tabId, startShell: !peer && !selected }
    })
  }

  return async (a, p, signal) => {
    if (pending.has(p)) return refuse('A terminal is just being opened in this project.')
    pending.add(p)
    try {
      return await run(a, p, signal)
    } catch (error) {
      signal?.throwIfAborted()
      const code = (error as { code?: string }).code
      if (code === 'session_gone' || code === 'terminal_target_changed') return stale()
      if (
        code &&
        [
          'busy',
          'orca_unavailable',
          'rejected',
          'relay_busy',
          'relay_timeout',
          'relay_unavailable',
          'relay_bad_response'
        ].includes(code)
      )
        return refuse(
          "Orca didn't confirm the result. The user should look at the list of sessions before it is opened again."
        )
      throw error
    } finally {
      pending.delete(p)
    }
  }
}
