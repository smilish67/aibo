import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { TabSpace, type Tab } from '@aibo/protocol'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { lockProject } from '../desk/access.ts'
import { getArea } from '../desk/areas.ts'
import { getTabs, saveTabs } from '../desk/tabs.ts'
import { embedded, operator } from '../desktop/host.ts'
import type { Answer } from './grounding.ts'

const inspect = z.strictObject({ action: z.enum(['workspace', 'list']) })
const open = z
  .strictObject({ action: z.enum(['open', 'new']), id: z.uuid().optional() })
  .refine((v) => v.action !== 'new' || !v.id)
type Result = { answer: Answer; facts?: unknown; refused?: boolean }
type Tool<T> = (a: Actor, p: string, input: T, signal?: AbortSignal) => Promise<Result>
export type TerminalTools = {
  orca: Tool<z.infer<typeof inspect>>
  /** open accepts only a facts.terminals[].id from this project's list.
   * These are relay session UUIDs or free local shell tab UUIDs, never Orca handles. */
  terminal: Tool<z.infer<typeof open>>
}
type Pair = {
  current(): boolean
  list(): Promise<string[]>
  create(): Promise<string>
  verify(id: string): Promise<void>
}
const refuse = (text: string): Result => ({ answer: { text }, refused: true })
const stale = () => refuse('터미널이 바뀌었거나 종료됐어요. 목록을 다시 확인해 주세요.')
const full = () => refuse('탭이 가득 찼어요. 사용하지 않는 탭을 닫고 다시 요청해 주세요.')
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
  const row = await db.one<{ prefix: string }>(sql`SELECT p.key_prefix AS prefix FROM projects p
    JOIN workspace_members wm ON wm.workspace_id=p.workspace_id
    JOIN auth_sessions s ON s.user_id=wm.user_id
    WHERE p.workspace_id=${a.workspaceId} AND p.id=${p} AND p.archived_at IS NULL
    AND wm.user_id=${a.user.id} AND wm.role='owner' AND s.device_id=${a.deviceId}
    AND s.expires_at>${new Date().toISOString()}`)
  if (!row) fail(403, 'terminal_access_denied')
  return row.prefix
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

const exec = promisify(execFile)
const workspace = z.object({
  id: z.string().min(1),
  repoId: z.string().min(1),
  path: z.string(),
  hostId: z.literal('local'),
  address: z.object({ environment: z.literal('local') }),
  isArchived: z.literal(false),
  isBare: z.literal(false),
  isMainWorktree: z.boolean()
})
// The model cannot choose an executable, directory, environment, selector or flag.
// Use a narrow child environment, even when the desktop inherited a pairing code.
async function localOrca(folder: string, list: boolean, signal?: AbortSignal) {
  const env: NodeJS.ProcessEnv = {}
  for (const key of [
    'HOME',
    'USERPROFILE',
    'LOCALAPPDATA',
    'APPDATA',
    'SystemRoot',
    'XDG_CONFIG_HOME',
    'XDG_RUNTIME_DIR',
    'TMPDIR',
    'TEMP'
  ])
    if (process.env[key]) env[key] = process.env[key]
  const dirs = (process.env.PATH ?? '')
    .split(delimiter)
    .filter((d) => isAbsolute(d) && resolve(d) !== folder && !resolve(d).startsWith(folder + sep))
  env.PATH = dirs.join(delimiter)
  const configured = process.env.ORCA_CLI_COMMAND
  const name =
    process.platform === 'linux' ? 'orca-ide' : process.platform === 'win32' ? 'orca.exe' : 'orca'
  let file = configured
  if (!file) {
    for (const dir of dirs) {
      const candidate = join(dir, name)
      if ((await stat(candidate).catch(() => null))?.isFile()) {
        file = candidate
        break
      }
    }
  }
  if (!file || !isAbsolute(file) || (await realpath(file)).startsWith(folder + sep)) return
  const executable = file
  async function query(args: string[]) {
    const { stdout } = await exec(executable, [...args, '--environment', 'local', '--json'], {
      cwd: folder,
      env,
      shell: false,
      windowsHide: true,
      maxBuffer: 512 * 1024,
      timeout: 5000,
      signal
    })
    return z
      .object({ ok: z.literal(true), result: z.record(z.string(), z.unknown()) })
      .parse(JSON.parse(stdout)).result
  }
  const work = workspace.parse(
    (await query(['worktree', 'show', '--worktree', 'path:' + folder])).worktree
  )
  if (work.path !== folder || work.id !== work.repoId + '::' + folder) return
  if (!list) return { mainWorktree: work.isMainWorktree }
  const result = await query(['terminal', 'list', '--worktree', 'id:' + work.id, '--limit', '100'])
  const rows = z
    .array(z.object({ worktreeId: z.literal(work.id) }))
    .max(100)
    .parse(result.terminals)
  return {
    mainWorktree: work.isMainWorktree,
    terminalCount: rows.length,
    limited: rows.length === 100 || result.truncated === true
  }
}

export function installTerminal(
  ctx: Context,
  paired: (a: Actor, p: string) => Pair | undefined
): TerminalTools {
  const { db, security } = ctx
  const pending = new Set<string>()
  async function run(
    a: Actor,
    p: string,
    input: z.infer<typeof inspect> | z.infer<typeof open>,
    signal?: AbortSignal
  ): Promise<Result> {
    const prefix = await authorize(db, a, p, signal)
    const local = embedded()
    const folder = local ? await localFolder(db, a, p) : undefined
    if (local && !folder) return refuse('이 PC에서 사용할 수 있는 로컬 작업 폴더를 확인해 주세요.')
    if (!local && a.areaId && a.areaId !== 'main')
      return refuse('연결된 오르카는 기본 작업공간에서만 사용할 수 있어요.')
    const peer = local ? undefined : paired(a, p)
    if (!local && !peer) return refuse('현재 프로젝트에 연결된 오르카가 없어요.')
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
      label: '작업공간과 터미널 확인'
    })
    await check(db)
    const space = await getTabs(db, a, p)
    const ids = peer ? await peer.list() : space.tabs.filter(localShell).map((t) => t.id)
    if (input.action === 'workspace' || input.action === 'list') {
      const list = input.action === 'list'
      const info = folder ? await localOrca(folder, list, signal).catch(() => undefined) : undefined
      await check(db)
      const status = peer
        ? '오르카에 연결돼 있어요.'
        : info
          ? '이 PC의 오르카 작업공간을 확인했어요.'
          : '이 폴더의 오르카 연결은 확인할 수 없어요.'
      const count = peer ? '등록된 세션 ' + ids.length + '개' : '아이보 셸 탭 ' + ids.length + '개'
      const cliCount =
        info?.terminalCount === undefined
          ? ''
          : ' · 오르카 터미널 ' + info.terminalCount + '개' + (info.limited ? ' 이상' : '')
      return {
        answer: { text: prefix + ' · ' + status + ' ' + count + cliCount },
        facts: {
          projectKey: prefix,
          source: peer ? 'relay' : 'local',
          orcaVerified: !!peer || !!info,
          ...info,
          count: ids.length,
          ...(list ? { terminals: ids.map((id, index) => ({ id, number: index + 1 })) } : {})
        }
      }
    }
    const explicit = 'id' in input ? input.id : undefined
    if (explicit && !ids.includes(explicit)) return stale()
    if (input.action === 'open' && !explicit && ids.length > 1)
      return refuse('터미널이 여러 개예요. 몇 번째 터미널을 열까요?')
    const selected = input.action === 'open' ? (explicit ?? ids[0]) : undefined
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
      label: selected ? '터미널 탭 선택' : '새 터미널 열기',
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
              '오르카 세션은 생성됐지만 탭이 가득 찼어요. 탭을 닫은 뒤 목록에서 세션을 선택해 주세요.'
            )
          : full()
      const tabId = existing?.id ?? randomUUID()
      if (!existing)
        next.tabs.push({
          id: tabId,
          kind: 'terminal',
          title: '터미널',
          ...(session ? { resourceId: session } : { launch: { agent: 'shell' as const } })
        })
      next.activeTabId = tabId
      await saveTabs(tx, a, p, TabSpace.parse(next))
      await check(tx)
      return {
        answer: {
          text: existing
            ? '터미널 탭을 선택했어요.'
            : session
              ? '오르카 세션을 터미널 탭에 연결했어요.'
              : '이 PC에 터미널 탭을 추가했어요.',
          target: { tabId }
        },
        facts: { id: session ?? tabId, created: !selected, source: peer ? 'relay' : 'local' }
      }
    })
  }

  async function invoke(...args: Parameters<typeof run>) {
    try {
      return await run(...args)
    } catch (error) {
      args[3]?.throwIfAborted()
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
        return refuse('오르카에서 결과를 확인하지 못했어요. 다시 열기 전에 세션 목록을 확인해 주세요.')
      throw error
    }
  }
  return {
    orca: async (a, p, input, signal) => invoke(a, p, inspect.parse(input), signal),
    async terminal(a, p, input, signal) {
      const request = open.parse(input)
      if (pending.has(p)) return refuse('이 프로젝트에서 터미널을 여는 중이에요.')
      pending.add(p)
      try {
        return await invoke(a, p, request, signal)
      } finally {
        pending.delete(p)
      }
    }
  }
}
