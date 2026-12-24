import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { AgentChoice, Id, Label, type Tab } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { localDay, localTime } from '../apps/clock.ts'
import { noted } from '../arcadia/journal.ts'
import { memoryOf } from '../arcadia/vault.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { getArea } from '../desk/areas.ts'
import { getTabs, onTabsSaved } from '../desk/tabs.ts'
import { sessionsOnBoard } from '../desk/windows.ts'
import { scrub } from '../secrets.ts'
import { list as values } from '../work/common.ts'
import {
  bringIn,
  Copy,
  folderOf,
  forgetCopy,
  inTurn,
  madeIn,
  makeCopy,
  putAway,
  takeOut,
  takeUp,
  vouch,
  type Home
} from './copies.ts'
import { diary, keepsDiary, linuxPath, operator, terminal, type Diarist, type Launch } from './host.ts'
import { pcOf, PcError, type Pc } from './pc.ts'
import { phoneAccess } from './phone.ts'

// Agent sessions of the PC app. The processes live with the window (native/sessions.cjs). Here the
// app remembers which sessions there are, what each one says about itself, and how to pick up its
// conversation after its process is gone. What was said stays in the agent's own files.
type Agent = AgentChoice['agent']
const State = z.enum(['idle', 'working', 'done', 'blocked', 'error'])
const Kind = z.enum(['permission', 'question', 'auth'])
const News = z.enum(['done', 'error', 'blocked', 'ended'])
const Target = z.object({ projectId: Id, areaId: Id, tabId: Id })
const Change = z.object({
  target: Target,
  alive: z.boolean(),
  exitCode: z.number().optional(),
  /** The app ended it, for example on its way out. */
  stopped: z.boolean().optional(),
  used: z.boolean(),
  worked: z.boolean(),
  heading: z.string().max(300).optional(),
  state: State.optional(),
  kind: Kind.optional(),
  progress: z.number().optional(),
  app: z.string().max(32).optional(),
  title: z.string().max(200).optional(),
  say: z.string().max(2100).optional(),
  parts: z
    .array(
      z.object({
        id: z.string(),
        state: State,
        kind: Kind.optional(),
        title: z.string().optional(),
        say: z.string().optional()
      })
    )
    .optional()
})
type Change = z.infer<typeof Change>
const Pasted = z.object({ target: Target, text: z.string() })
const From = z.object({ id: Id, room: z.string() })
const Kept = z.object({
  id: Id,
  userId: Id,
  workspaceId: Id,
  projectId: Id,
  areaId: Id,
  agent: AgentChoice.shape.agent,
  model: AgentChoice.shape.model,
  /** An agent someone started by hand in a plain shell. */
  inside: AgentChoice.shape.agent.optional(),
  name: z.string().optional(),
  title: z.string().optional(),
  first: z.string().optional(),
  conversation: z.string().optional(),
  by: z.enum(['aibo', 'phone']).optional(),
  /** Aibo gave it work and has not heard how it went. */
  asked: z.literal(true).optional(),
  /** What Aibo has not told the person yet. */
  news: News.optional(),
  /** The issue it works on. */
  issue: Id.optional(),
  /** The message in a channel, and its room, that called Aibo for this. */
  from: From.optional(),
  /** It works in a copy of the project that is its own. */
  copy: Copy.optional(),
  state: State.optional(),
  kind: Kind.optional(),
  say: z.string().optional(),
  used: z.boolean().default(false),
  /** Short prints of what Aibo typed into it, so that it never passes for the person's. */
  given: z.array(z.string()).optional(),
  /** Up to when what the person typed into it is in the journal. */
  read: z.number().optional(),
  /** When something was pasted into it that has not been read back from the list yet. */
  pasted: z.number().optional(),
  /** When its process was heard of last. Later rows of its conversation were typed elsewhere. */
  until: z.number().optional(),
  hidden: z.boolean().optional(),
  startedAt: z.string(),
  changedAt: z.string()
})
type Kept = z.infer<typeof Kept>
type Live = Pick<Change, 'progress' | 'parts'>
export type WorkSession = {
  id: string
  projectId: string
  areaId: string
  agent: Agent
  model?: string
  title: string
  named: boolean
  state?: z.infer<typeof State>
  kind?: z.infer<typeof Kind>
  progress?: number
  say?: string
  parts: NonNullable<Change['parts']>
  alive: boolean
  /** A tab shows it at the moment. */
  open: boolean
  /** Someone looks at it on their phone right now. */
  phone: boolean
  /** A terminal without an agent in one of the tabs. */
  plain?: true
  by?: 'aibo' | 'phone'
  news?: z.infer<typeof News>
  issue?: { id: string; key: string }
  from?: z.infer<typeof From>
  /** It works in a copy of its own. `waits`: something in there is not in the project yet. */
  copy?: { branch: string; waits?: true }
  startedAt: string
  changedAt: string
}
/** What Aibo gives a new session. */
type Order = {
  agent: Exclude<Agent, 'shell'>
  model?: string
  title: string
  issue?: string
  from?: z.infer<typeof From>
  /** It gets a copy of the project for itself. */
  ownCopy?: boolean
  /** The words it begins with. They may need to say what is not in its copy. */
  task: string | ((copy?: Made) => string)
}
export type Made = {
  folder: string
  branch: string
  /** What the person has not committed, and what Git ignores. Neither is in the copy. */
  left: string[]
  missing: string[]
}

type Heard = {
  change?: unknown
  pasted?: unknown
  /** What a session shows to a place outside the PC's own windows. */
  viewer?: number
  event?: Scene
}
export type Scene =
  | { type: 'ready'; windowsPty?: { backend?: 'conpty' | 'winpty'; buildNumber?: number } }
  | { type: 'data'; data: string }
  | { type: 'exit'; exitCode: number }
  | { type: 'moved' | 'stopped' | 'error' }

const agentNames: Record<Exclude<Agent, 'shell'>, string> = {
  agy: 'AGY',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  copilot: 'Copilot',
  claude: 'Claude Code'
}
export const agentName = (agent: Agent) => (agent === 'shell' ? tr('Terminal') : agentNames[agent])
// What the programs call themselves in their status reports.
const apps: Record<string, Agent> = {
  antigravity: 'agy',
  'claude-code': 'claude',
  codex: 'codex',
  opencode: 'opencode'
}
/** How a conversation is picked up again. Agents missing here start afresh. */
const resume: Partial<Record<Agent, (id: string) => string[]>> = {
  claude: (id) => ['--resume', id],
  codex: (id) => ['resume', id],
  agy: (id) => ['--conversation', id],
  opencode: (id) => ['--session', id]
}
/** Two of them take the number of a new conversation from outside. */
const begin: Partial<Record<Agent, () => { id: string; args: string[] }>> = {
  claude: () => {
    const id = randomUUID()
    return { id, args: ['--session-id', id] }
  },
  opencode: () => {
    const id = 'ses_' + randomBytes(13).toString('hex')
    return { id, args: ['--session', id] }
  }
}
const conversationId = /^[A-Za-z0-9_-]{8,80}$/
const line = (text: string, most: number) => {
  const plain = text.replace(/\s+/gu, ' ').trim()
  return plain.length > most ? plain.slice(0, most - 1).trimEnd() + '…' : plain
}
// Each of the three writes one JSON object a line, with its own names for the same things.
const Entry = z.union([
  z.object({ timestamp: z.number(), project: z.string(), sessionId: z.string(), display: z.string() }),
  z.object({
    timestamp: z.number(),
    workspace: z.string(),
    conversationId: z.string(),
    display: z.string()
  }),
  z.object({ ts: z.number(), session_id: z.string(), text: z.string() })
])
type Row = { at: number; id: string; text: string; folder?: string }
export function entries(text: string): Row[] {
  return text.split('\n').flatMap((row) => {
    let value: unknown
    try {
      value = JSON.parse(row)
    } catch {
      return []
    }
    const { data } = Entry.safeParse(value)
    if (!data) return []
    if ('ts' in data) return [{ at: data.ts * 1000, id: data.session_id, text: data.text }]
    const [folder, id] =
      'project' in data ? [data.project, data.sessionId] : [data.workspace, data.conversationId]
    return [{ at: data.timestamp, id, text: data.display, folder }]
  })
}

const letters = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
/** An agent may trim or reflow what it lists, so only the letters are compared. */
const print = (text: string) => createHash('sha256').update(letters(text)).digest('hex').slice(0, 16)
// What an agent puts in the place of something pasted, and how its own commands begin.
const pasted = /\[(?:\.\.\.)?(?:pasted|truncated|image)\b[^\]\n]*\]/gi
const commanded = /^(?:!|\/[\w:-]+(?:\s|$))/
/** The row without these texts, which are given in their letters. */
function without(row: string, texts: string[]) {
  let rest = row.normalize('NFKC')
  let found = false
  for (const text of texts.toSorted((x, y) => y.length - x.length)) {
    // So few may stand anywhere.
    if (text.length < 4) continue
    const places: number[] = []
    let [all, at] = ['', 0]
    for (const sign of rest) {
      const own = letters(sign)
      all += own
      for (let i = 0; i < own.length; i++) places.push(at)
      at += sign.length
    }
    const from = all.indexOf(text)
    if (from < 0) continue
    rest = rest.slice(0, places[from]) + ' ' + rest.slice(places[from + text.length] ?? rest.length)
    found = true
  }
  return found ? rest : row
}
/** The person's own words in a row of an agent's list, if there are any. */
function typed(row: string, given: Set<string>, others: string[]) {
  const words = without(row.replace(pasted, ' '), others).trim()
  if (commanded.test(words) || !letters(words)) return
  return given.has(print(row)) || given.has(print(words)) ? undefined : words
}
/** A conversation of a session, in the list of the agent that had it. */
type Spoken = { s: Kept; agent: Diarist; conversation: string }
function spoken(s: Kept): Spoken | undefined {
  const agent = s.inside ?? s.agent
  if (s.conversation && keepsDiary(agent)) return { s, agent, conversation: s.conversation }
}
/** How much of a list is read for the journal. */
const listed = 1024 * 1024

const most = 60
/** Copies of sessions that rest stay on the disk up to this number. */
const atHand = 12
export type WorkSessions = Awaited<ReturnType<typeof build>>
const installed = new WeakMap<Context, WorkSessions>()
/** Absent outside the PC app. */
export const workSessions = (ctx: Context) => installed.get(ctx)

async function build(ctx: Context, pc: Pc) {
  const { app, db, dataRoot } = ctx
  const folder = join(dataRoot, 'sessions')
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const all = new Map<string, Kept>()
  const live = new Map<string, Live>()
  /** Conversation numbers handed to an agent that has not used them yet. */
  const planned = new Map<string, string>()
  const resumed = new Map<string, number>()
  /** What Aibo fetched last from each, in case it can't tell it after all. */
  const fetched = new Map<string, NonNullable<Kept['news']>>()
  /** Sessions shown by a tab. A session started by Aibo has none until someone looks. */
  const shown = new Set<string>()
  for (const file of await readdir(folder)) {
    if (!file.endsWith('.json')) continue
    const text = await readFile(join(folder, file), 'utf8').catch(() => '')
    try {
      const kept = Kept.parse(JSON.parse(text))
      // Nothing runs before the window starts it. Only what was finished still counts.
      if (kept.state !== 'done' && kept.state !== 'error') kept.state = kept.kind = undefined
      if (kept.asked || kept.news === 'blocked') kept.news = 'ended'
      kept.asked = undefined
      all.set(kept.id, kept)
    } catch {
      // A file that was cut short says nothing. The agent still has the conversation.
    }
  }

  let writing: Promise<unknown> = Promise.resolve()
  const path = (id: string) => join(folder, id.replace(/[^A-Za-z0-9_.-]/g, '_') + '.json')
  /** `quietly`: nothing happened that the person would call news. */
  function save(kept: Kept, quietly = false) {
    if (!quietly) kept.changedAt = new Date().toISOString()
    const text = JSON.stringify(kept)
    writing = writing.then(async () => {
      const tmp = path(kept.id) + '.' + randomUUID()
      await writeFile(tmp, text, { mode: 0o600 })
      await rename(tmp, path(kept.id))
    })
    writing = writing.catch(() => {})
    return writing
  }
  function forget(id: string) {
    const s = all.get(id)
    all.delete(id)
    words.delete(id)
    pastes.delete(id)
    const gone = () => (writing = writing.then(() => rm(path(id), { force: true })).catch(() => {}))
    // The file goes last. Without it nobody would know whose copy is still lying there. One that
    // could not be put away has its next turn when the app starts again.
    if (s?.copy)
      void shelve(s, true).then(
        () => s.copy!.away && gone(),
        () => {}
      )
    else void gone()
  }

  /** The folder of the project a session belongs to. */
  async function homeOf(s: Kept): Promise<Home> {
    const area = await getArea(db, person(s), s.projectId, s.areaId)
    if (!area?.folder) fail(404, 'area_not_found')
    return { host: area.host, folder: area.folder }
  }
  /** When a session was last called for. A moment may pass until its agent runs. */
  const called = new Map<string, number>()
  const needed = (s: Kept) => live.has(s.id) || Date.now() - (called.get(s.id) ?? 0) < 60000
  /** Takes the copy of a session that rests off the disk, whatever waits in it. That stays in Git. */
  async function shelve(s: Kept, forGood = false) {
    const { copy } = s
    if (!copy) return
    const home = await homeOf(s)
    await inTurn(home, async () => {
      if (needed(s)) return
      const keep = async () => void (all.has(s.id) && (await save(s, true)))
      await putAway(home, copy, s.id, titleOf(s), keep)
      if (forGood) await forgetCopy(home, copy, s.id)
    })
  }
  /** Looks whether a copy has something for the project, and lets go of those nobody needs. */
  async function settle(s: Kept) {
    const { copy } = s
    if (!copy || copy.away) return
    const home = await homeOf(s)
    const before = copy.waits
    await inTurn(home, () => madeIn(home, copy, s.id))
    if (copy.waits !== before) {
      await save(s, true)
      news()
    }
    if (!copy.waits) await shelve(s)
    const resting = [...all.values()]
      .filter((o) => o.copy && !o.copy.away && !needed(o))
      .sort((x, y) => y.changedAt.localeCompare(x.changedAt))
    for (const old of resting.slice(atHand)) await shelve(old)
  }
  const later = (work: Promise<unknown>) =>
    void work.catch((error) => app.log.warn({ code: error?.code }, 'Could not look after a copy'))
  /** For a person who is looking at something else. The window and the phone decide whether to show it. */
  function notice(s: Kept) {
    if ((s.inside ?? s.agent) === 'shell') return
    const what =
      s.state === 'done'
        ? tr("It's finished")
        : s.state === 'error'
          ? tr('Something went wrong and it stopped')
          : {
              permission: tr('Needs your OK'),
              question: tr('It has a question'),
              auth: tr('It needs a login')
            }[s.kind ?? 'permission']
    pc.send({ op: 'notice', target: targetOf(s), title: titleOf(s), body: s.say ?? what, what })
    void phoneAccess(ctx)?.notify(s.userId, {
      title: titleOf(s),
      body: s.say ? what + ' · ' + s.say : what,
      tag: 'session-' + s.id,
      to: 'work/' + s.id
    })
  }
  let telling: NodeJS.Timeout | undefined
  const onlookers = new Set<() => void>()
  function news() {
    telling ??= setTimeout(() => {
      telling = undefined
      for (const tell of onlookers) tell()
      // The window's process knows only what an agent calls its work, not the name it has here.
      const names = [...live.keys()].flatMap((id) => {
        const s = all.get(id)
        return s ? [[id, titleOf(s)]] : []
      })
      pc.send({ op: 'news', names })
    }, 40)
  }

  // Requests to the process that holds the terminals.
  function ask(op: 'start' | 'type' | 'read' | 'end' | 'looking', message: object = {}, ms = 8000) {
    return pc.ask(op, message, ms).catch((error) => {
      const reason = error instanceof PcError ? error.message : 'unavailable'
      const code =
        reason === 'gone' ? 'session_gone' : reason === 'busy' ? 'session_busy' : 'session_unavailable'
      throw Object.assign(Error(reason), {
        statusCode: code === 'session_unavailable' ? 503 : 409,
        code
      })
    })
  }
  // A phone looks at a session through Core. The process of the windows sees one more viewer.
  let looks = 0
  const viewers = new Map<number, { id: string; tell: (event: Scene) => void }>()
  const onPhone = (id: string) => [...viewers.values()].some((v) => v.id === id)
  const targetOf = (s: Kept) => ({ projectId: s.projectId, areaId: s.areaId, tabId: s.id })

  /** The keys of the issues sessions work on, as they were read last. */
  const issues = new Map<string, { id: string; key: string }>()
  async function readIssues(of: Kept[]) {
    const ids = [...new Set(of.flatMap((s) => s.issue ?? []))]
    if (!ids.length) return
    const rows = await db.rows<{ id: string; key: string }>(sql`
      SELECT i.id,i.issue_key AS "key" FROM active_issues i JOIN projects p ON p.id=i.project_id
      WHERE p.archived_at IS NULL AND i.id IN (${values(ids)})`)
    for (const id of ids) issues.delete(id)
    for (const { id, key } of rows) issues.set(id, { id, key })
  }
  function titleOf(s: Kept) {
    return s.name ?? s.title ?? s.first ?? agentName(s.inside ?? s.agent)
  }
  function view(s: Kept): WorkSession {
    const { progress, parts = [] } = live.get(s.id) ?? {}
    return {
      id: s.id,
      projectId: s.projectId,
      areaId: s.areaId,
      agent: s.inside ?? s.agent,
      model: s.model,
      title: titleOf(s),
      named: !!s.name,
      state: s.state,
      kind: s.kind,
      progress,
      say: s.say,
      parts,
      alive: live.has(s.id),
      open: shown.has(s.id),
      phone: onPhone(s.id),
      by: s.by,
      news: s.news,
      issue: issues.get(s.issue ?? ''),
      from: s.from,
      copy: s.copy && { branch: s.copy.branch, waits: s.copy.waits },
      startedAt: s.startedAt,
      changedAt: s.changedAt
    }
  }

  /** What Aibo said to a session last. Several that begin at the same moment are told apart by it. */
  const words = new Map<string, string>()
  /** What the person pasted into a session, in its letters. Whose words those are nobody knows. They
   * stay off the disk, because keys are pasted as well. */
  const pastes = new Map<string, string[]>()
  async function pastedInto({ target, text }: z.infer<typeof Pasted>) {
    const s = all.get(target.tabId)
    if (!s || s.projectId !== target.projectId || s.areaId !== target.areaId) return
    pastes.set(s.id, [...(pastes.get(s.id) ?? []), letters(text)].slice(-20))
    if (s.pasted) return
    // Codex notes only the second.
    s.pasted = Math.floor(Date.now() / 1000) * 1000
    await save(s, true)
  }
  const alike = (text: string, id: string) =>
    words.has(id) && line(text, 200) === line(words.get(id)!, 200)
  /** Find the conversation a request just went to, by the moment and the folder it was made in. */
  async function locate(s: Kept, at: number) {
    const agent = s.inside ?? s.agent
    if (!keepsDiary(agent)) return
    const home = await homeOf(s)
    const folder = s.copy ? folderOf(s.copy) : home.folder
    const here = home.host === 'local' ? folder : linuxPath(folder, home.host)
    for (const wait of [1200, 4000]) {
      await new Promise((resolve) => setTimeout(resolve, wait))
      const near = entries(await diary(home.host, agent))
        .filter((row) => (!row.folder || row.folder === here) && Math.abs(row.at - at) < 4000)
        .filter((row) => ![...all.values()].some((o) => o !== s && o.conversation === row.id))
        .filter((row) => alike(row.text, s.id) || ![...words.keys()].some((id) => alike(row.text, id)))
        .sort(
          (a, b) =>
            Number(alike(b.text, s.id)) - Number(alike(a.text, s.id)) ||
            Math.abs(a.at - at) - Math.abs(b.at - at)
        )[0]
      if (!near || !conversationId.test(near.id)) continue
      if (all.get(s.id) !== s) return
      s.conversation = near.id
      s.first ??= line(scrub(near.text), 80) || undefined
      await save(s)
      // A very short turn is over before its conversation is known.
      if (s.state !== 'working') soon(spoken(s))
      return news()
    }
  }
  const person = (s: Kept): Actor => ({
    user: { id: s.userId, email: '', name: '' },
    deviceId: '',
    workspaceId: s.workspaceId,
    role: 'owner',
    areaId: s.areaId
  })

  async function journal({ s, agent }: Spoken, rows: Row[]) {
    const given = new Set([...all.values(), s].flatMap((o) => o.given ?? []))
    // They may have written on in a line that Aibo had begun.
    const others = [...(pastes.get(s.id) ?? []), letters(words.get(s.id) ?? '')]
    const project = await db.one<{ name: string }>(
      sql`SELECT name FROM projects WHERE id=${s.projectId}`
    )
    const where = tr('- Typed to: {agent}, “{name}”', {
      agent: agentName(agent),
      name: line(scrub(titleOf(s)), 120)
    })
    const entries = rows.flatMap((row) => {
      const own = typed(row.text, given, others)
      if (!own) return []
      const at = new Date(row.at)
      const head = `## ${localTime(at)} ${project?.name ?? tr('No project')}`
      const entry = [head, noted('asked', line(scrub(own), 1200)), where].join('\n')
      return [JSON.stringify([localDay(at), entry])]
    })
    for (const once of new Set(entries)) {
      const [day, entry] = JSON.parse(once) as [string, string]
      await memoryOf(ctx, person(s)).journal(day, entry)
    }
  }
  /** Each list is read once, however many sessions on that machine are in it. */
  async function readTyped(sessions: Spoken[]) {
    const lists = new Map<string, Row[]>()
    for (const from of sessions) {
      const { s, agent, conversation } = from
      const home = await homeOf(s).catch(() => undefined)
      if (!home || s.read === undefined) continue
      const key = home.host + ' ' + agent
      const rows = lists.get(key) ?? entries(await diary(home.host, agent, listed).catch(() => ''))
      lists.set(key, rows)
      const since = s.read
      const until = live.has(s.id) ? Date.now() : (s.until ?? 0)
      const fresh = rows
        .filter((row) => row.id === conversation && row.at > since && row.at <= until)
        .sort((a, b) => a.at - b.at)
      if (!fresh.length) continue
      // What was pasted before the last start can no longer be told from what they typed.
      const unclear = pastes.has(s.id) ? undefined : s.pasted
      await journal(from, unclear ? fresh.filter((row) => row.at < unclear) : fresh)
      s.read = fresh.at(-1)!.at
      if (s.pasted && s.read >= s.pasted) delete s.pasted
      if (all.get(s.id) === s) await save(s, true)
    }
  }
  let learning: Promise<unknown> = Promise.resolve()
  /** One reading at a time, or a row could be written twice. */
  function learn(sessions: Spoken[]) {
    learning = learning
      .then(() => readTyped(sessions))
      .catch((error) => app.log.warn({ code: error?.code }, 'Could not read what was typed'))
    return learning
  }
  /** A moment later, so that the agent has finished its list. */
  function soon(from: Spoken | undefined) {
    if (from) setTimeout(() => void learn([from]), 1000).unref()
  }

  async function heard(change: Change) {
    const s = all.get(change.target.tabId)
    if (!s || s.projectId !== change.target.projectId || s.areaId !== change.target.areaId) return
    const before = s.state
    // Whoever leaves an agent takes its conversation along, before it has been read.
    const spokenBefore = spoken(s)
    s.until = Date.now()
    const program = change.app ? apps[change.app] : undefined
    if (s.agent === 'shell') {
      if (program) s.inside = program
      // Whoever leaves the agent is back in a plain shell.
      else if (change.alive && !change.state) s.inside = s.conversation = undefined
    }
    s.state = change.state
    s.kind = change.kind
    s.say = change.say
      ? line(change.say, 400)
      : change.state === before || !change.alive
        ? s.say
        : undefined
    s.used ||= change.used
    if (change.title) s.title = line(change.title, 120)
    else if ((s.inside ?? s.agent) === 'claude' && change.heading) {
      // Claude Code writes what it is about in the window title, behind a sign that it moves.
      const topic = line(change.heading.replace(/^[^\p{L}\p{N}]+/u, ''), 120)
      if (topic && !/^claude( code)?$/i.test(topic)) s.title = topic
    }
    if (change.worked && planned.has(s.id)) {
      s.conversation = planned.get(s.id)
      planned.delete(s.id)
    }
    const turned = s.state !== before
    if (s.news === 'blocked' && s.state !== 'blocked') s.news = undefined
    if (s.asked) {
      if (s.state === 'done' || s.state === 'error' || (s.state === 'blocked' && turned))
        s.news = s.state
      // Whoever leaves an agent by hand knows that it is over. One that ends before anything came
      // of it has not been left by anybody.
      else if (!change.alive && (change.stopped || change.exitCode || !s.used)) s.news = 'ended'
      if (!change.alive || (s.news && s.news !== 'blocked')) s.asked = undefined
    }
    if (turned && (s.state === 'done' || s.state === 'error' || s.state === 'blocked')) notice(s)
    if (change.alive) {
      live.set(s.id, { progress: change.progress, parts: change.parts })
      called.delete(s.id)
    } else {
      live.delete(s.id)
      planned.delete(s.id)
      // A conversation the agent no longer has must not be asked for again.
      const since = resumed.get(s.id)
      if (since && change.exitCode && !change.used && Date.now() - since < 10000)
        s.conversation = undefined
      resumed.delete(s.id)
    }
    // Nothing was ever said in it, or it is a plain shell: there is nothing to come back to. What
    // is still to be told about it stays until then.
    if (!change.alive && !s.news && (!s.used || !(s.inside ?? s.agent !== 'shell'))) forget(s.id)
    else await save(s)
    if ((before === 'working' && s.state !== 'working') || !change.alive) soon(spoken(s) ?? spokenBefore)
    if (s.state === 'working' && before !== 'working') {
      // After a yes it goes on with the same request. Whatever is new in a list came from elsewhere.
      if (before !== 'blocked' || !s.conversation) void locate(s, Date.now()).catch(() => {})
    } else if (s.copy && all.has(s.id) && (turned || !change.alive)) later(settle(s))
    news()
    if (!change.alive) await prune(s.projectId)
  }
  pc.on(async (message: Heard) => {
    if (message.viewer !== undefined) {
      const { event, viewer } = message
      const place = viewers.get(viewer)
      if (event && !['ready', 'data'].includes(event.type) && viewers.delete(viewer)) news()
      return void (event && place?.tell(event))
    }
    if (message.pasted) {
      const { data } = Pasted.safeParse(message.pasted)
      return void (data && (await pastedInto(data)))
    }
    const { data } = Change.safeParse(message.change)
    if (data) await heard(data)
  })
  async function prune(project: string) {
    const past = [...all.values()]
      .filter((s) => s.projectId === project && !live.has(s.id) && !shown.has(s.id))
      .sort((a, b) => b.changedAt.localeCompare(a.changedAt))
    for (const s of past.slice(most)) if (s.hidden || !s.copy?.waits) forget(s.id)
  }

  /** What to run for a session: its conversation again, or a new one. */
  async function command(s: Kept): Promise<Launch & { enter?: string }> {
    const home = await homeOf(s)
    const { copy } = s
    if (copy) {
      called.set(s.id, Date.now())
      const { away } = copy
      await inTurn(home, () => takeUp(home, copy, s.id))
      if (away) await save(s, true)
      called.set(s.id, Date.now())
    }
    const folder = copy ? folderOf(copy) : home.folder
    // What its conversation got while nothing ran here was typed elsewhere. Codex counts in seconds.
    if (!live.has(s.id)) s.read = Math.floor(Date.now() / 1000) * 1000 - 1
    const choice = { agent: s.agent, model: s.model }
    const again = s.conversation
    if (s.agent === 'shell') {
      const run = await terminal(home.host, folder, choice)
      // An agent that was running in a shell comes back the same way it was started.
      const args = s.inside && again ? resume[s.inside]?.(again) : undefined
      return args ? { ...run, enter: [s.inside, ...args].join(' ') } : run
    }
    if (live.has(s.id)) return terminal(home.host, folder, choice)
    const trust = copy && s.agent === 'agy' ? await vouch(home, copy) : []
    const args = again && resume[s.agent]?.(again)
    if (args) {
      resumed.set(s.id, Date.now())
      return terminal(home.host, folder, choice, [...args, ...trust])
    }
    const fresh = begin[s.agent]?.()
    if (fresh) planned.set(s.id, fresh.id)
    return terminal(home.host, folder, choice, [...(fresh?.args ?? []), ...trust])
  }
  function remember(a: Actor, p: string, id: string, choice: AgentChoice, more: Partial<Kept> = {}) {
    const known = all.get(id)
    if (known) {
      if (known.userId !== a.user.id || known.projectId !== p || known.areaId !== (a.areaId ?? 'main'))
        fail(404, 'unknown_tab')
      if (known.hidden) known.hidden = undefined
      return known
    }
    const now = new Date().toISOString()
    const s: Kept = {
      id,
      userId: a.user.id,
      workspaceId: a.workspaceId,
      projectId: p,
      areaId: a.areaId ?? 'main',
      agent: choice.agent,
      model: choice.model,
      used: false,
      startedAt: now,
      changedAt: now,
      ...more
    }
    all.set(id, s)
    return s
  }
  function find(a: Actor, id: string) {
    const s = all.get(id)
    if (!s || s.userId !== a.user.id || s.workspaceId !== a.workspaceId) fail(404, 'unknown_session')
    return s
  }
  const visible = (s: Kept) =>
    !s.hidden &&
    ((s.inside ?? s.agent) === 'shell'
      ? // Nothing runs on the PC unseen. A terminal a phone has started has no tab there.
        s.by === 'phone' && live.has(s.id) && !shown.has(s.id)
      : // One that can't go on with its conversation is worth a line while its work waits.
        live.has(s.id) || !!s.news || !!s.copy?.waits || (s.used && !!s.conversation))

  // A terminal nobody can reach any more ends, unless an agent is in the middle of something.
  // The short wait leaves room to undo a closed tab.
  function leave(a: Actor, s: Kept) {
    setTimeout(() => {
      const stays = (s.inside ?? s.agent) !== 'shell' && s.used
      if (shown.has(s.id) || !live.has(s.id) || stays) return
      void sessionsOnBoard(db, a, s.projectId)
        .then((kept) => !kept.has(s.id) && ask('end', { target: targetOf(s) }))
        .catch(() => {})
    }, 12000).unref()
  }
  async function end(a: Actor, id: string) {
    const s = find(a, id)
    s.asked = s.news = undefined
    if (live.has(id)) await ask('end', { target: targetOf(s) })
  }
  const phone = phoneAccess(ctx)
  if (phone) {
    phone.hooks.atPc = async () => (await ask('looking', {}, 1500).catch(() => false)) === true
    phone.hooks.waiting.push(
      (userId) => [...all.values()].filter((s) => s.userId === userId && s.state === 'blocked').length
    )
  }
  onTabsSaved(ctx, (a, p, space) => {
    const area = a.areaId ?? 'main'
    const now = new Set(space.tabs.filter((t) => t.kind === 'terminal').map((t) => t.id))
    let moved = false
    for (const s of all.values()) {
      if (s.userId !== a.user.id || s.projectId !== p || s.areaId !== area) continue
      if (now.has(s.id)) {
        moved ||= !shown.has(s.id)
        shown.add(s.id)
      } else if (shown.delete(s.id)) {
        moved = true
        if (live.has(s.id)) leave(a, s)
      }
    }
    if (moved) news()
  })

  const self = {
    /** The launch description for a tab, asked for by the window that shows it. */
    async describe(a: Actor, p: string, id: string, tab?: Tab) {
      const known = all.get(id)
      const kept = !tab && !known ? await sessionsOnBoard(db, a, p) : undefined
      if (kept && !kept.has(id)) fail(404, 'unknown_tab')
      const s = remember(
        a,
        p,
        id,
        tab?.launch ?? kept?.get(id) ?? { agent: known?.agent ?? 'shell', model: known?.model }
      )
      if (tab) shown.add(id)
      return command(s)
    },
    async list(a: Actor, p?: string, shells = false) {
      const kept = await sessionsOnBoard(db, a, p)
      const listed = (s: Kept) => visible(s) || (live.has(s.id) && kept.has(s.id))
      const mine = [...all.values()].filter(
        (s) =>
          s.userId === a.user.id &&
          s.workspaceId === a.workspaceId &&
          (!p || s.projectId === p) &&
          (listed(s) || (shells && live.has(s.id) && shown.has(s.id)))
      )
      const projects = new Set(
        (
          await db.rows<{ id: string }>(
            sql`SELECT id FROM projects WHERE workspace_id=${a.workspaceId} AND archived_at IS NULL`
          )
        ).map((row) => row.id)
      )
      // After a restart nobody has saved the tabs yet, so look at what is there.
      const rooms = new Set(mine.map((s) => s.projectId + '\n' + s.areaId))
      for (const room of rooms) {
        const [project, areaId] = room.split('\n')
        const { tabs } = await getTabs(db, { ...a, areaId }, project)
        const open = new Set(tabs.map((t) => t.id))
        for (const s of mine)
          if (s.projectId === project && s.areaId === areaId)
            if (open.has(s.id)) shown.add(s.id)
            else shown.delete(s.id)
      }
      await readIssues(mine)
      return mine
        .filter((s) => projects.has(s.projectId))
        .sort((x, y) => x.startedAt.localeCompare(y.startedAt))
        .map((s) => (listed(s) ? view(s) : { ...view(s), plain: true as const }))
    },
    async start(a: Actor, p: string, { agent, model, title, issue, from, ownCopy, task }: Order) {
      const s = remember(
        a,
        p,
        randomUUID(),
        { agent, model },
        { by: 'aibo', asked: true, name: line(title, 80), issue, from }
      )
      let made: Made | undefined
      try {
        if (ownCopy) {
          const home = await homeOf(s)
          const { copy, left, missing } = await inTurn(home, () => makeCopy(dataRoot, home, s.id))
          s.copy = copy
          made = { folder: folderOf(copy), branch: copy.branch, left, missing }
        }
        const spec = await command(s)
        const text = typeof task === 'string' ? task : task(made)
        words.set(s.id, text)
        s.given = [print(text)]
        await save(s)
        await ask('start', { target: targetOf(s), spec, text }, 15000)
      } catch (error) {
        for (const known of [planned, called, words]) known.delete(s.id)
        forget(s.id)
        throw error
      }
      await save(s)
      await readIssues([s])
      news()
      return { ...view(s), made }
    },
    /** What a session has made in its copy, and where that is. */
    async made(a: Actor, id: string) {
      const s = find(a, id)
      const { copy } = s
      if (!copy) return
      const home = await homeOf(s)
      const { files, left } = await inTurn(home, () => madeIn(home, copy, s.id))
      return { folder: copy.away ? undefined : folderOf(copy), branch: copy.branch, files, left }
    },
    /** Brings what a session made in its copy into the folder of the project. */
    async bring(a: Actor, id: string) {
      const s = find(a, id)
      const { copy } = s
      if (!copy) fail(409, 'session_without_copy')
      if (live.has(id) && s.state === 'working') fail(409, 'session_working')
      const home = await homeOf(s)
      await readIssues([s])
      const key = issues.get(s.issue ?? '')?.key
      const title = titleOf(s)
      const done = await inTurn(home, async () => {
        await takeUp(home, copy, s.id)
        const name = !key || title.includes(key) ? title : key + ' ' + title
        return bringIn(home, copy, name).finally(() => save(s, true))
      })
      news()
      // The work is done. Its agent rests, and goes on in a fresh copy when somebody talks to it.
      const watched = shown.has(id) || onPhone(id)
      if (done && live.has(id) && !watched && s.state !== 'blocked') await end(a, id)
      else later(settle(s))
      return done
    },
    /** Takes a merge out of the project again, the last one when none is named. It stays in the copy. */
    async takeBack(a: Actor, id: string, merge?: string) {
      const s = find(a, id)
      const { copy } = s
      if (!copy) fail(409, 'session_without_copy')
      const home = await homeOf(s)
      await inTurn(home, () => takeOut(home, copy, s.id, merge))
      await save(s, true)
      news()
    },
    /** Something new for a phone, which starts with the first look at it. */
    async add(a: Actor, choice: AgentChoice & { projectId: string }) {
      const s = remember({ ...a, areaId: 'main' }, choice.projectId, randomUUID(), choice, {
        by: 'phone'
      })
      await save(s)
      return view(s)
    },
    /** Shows a session on a phone, and starts it when it was put away. */
    async look(
      a: Actor,
      id: string,
      size: { cols: number; rows: number },
      tell: (e: Scene) => void,
      tabOf?: { projectId: string; areaId: string }
    ) {
      if (!all.has(id) && tabOf) {
        // A terminal nobody has looked at yet starts now, as it would on the PC.
        const place = { ...a, areaId: tabOf.areaId }
        const { tabs } = await getTabs(db, place, tabOf.projectId)
        const tab = tabs.find((t) => t.id === id && t.kind === 'terminal')
        if (tab) remember(place, tabOf.projectId, id, tab.launch ?? { agent: 'shell' })
        if (tab) shown.add(id)
      }
      const s = find(a, id)
      const spec = await command(s)
      const viewer = ++looks
      viewers.set(viewer, { id, tell })
      pc.send({ op: 'look', viewer, target: targetOf(s), spec, ...size })
      news()
      return (touch: {
        write?: string
        ack?: number
        seen?: true
        size?: typeof size
        leave?: true
      }) => {
        if (!viewers.has(viewer)) return
        pc.send({ op: 'touch', viewer, ...touch })
        if (touch.leave && viewers.delete(viewer)) news()
      }
    },
    get: (a: Actor, id: string) => view(find(a, id)),
    known(a: Actor, id: string) {
      const s = all.get(id)
      return s && s.userId === a.user.id && s.workspaceId === a.workspaceId ? view(s) : undefined
    },
    /** Its window was taken from the board. */
    left(a: Actor, id: string) {
      const s = all.get(id)
      if (s && s.userId === a.user.id && live.has(id)) leave(a, s)
    },
    /** Tells when any session has changed. The list says how. */
    onChange(tell: () => void) {
      onlookers.add(tell)
      return () => void onlookers.delete(tell)
    },
    /** A session that was put away wakes up first. */
    async tell(a: Actor, id: string, text: string) {
      const s = find(a, id)
      // Words typed into a plain shell would run as commands.
      if ((s.inside ?? s.agent) === 'shell') fail(404, 'unknown_session')
      if (s.state === 'blocked') fail(409, 'session_blocked')
      s.asked = true
      s.news = undefined
      words.set(id, text)
      s.given = [...(s.given ?? []), print(text)].slice(-100)
      await save(s, true)
      if (!live.has(id)) {
        const spec = await command(s)
        s.hidden = undefined
        await ask('start', { target: targetOf(s), spec, text }, 15000)
        return 'waiting' as const
      }
      return (await ask('type', { target: targetOf(s), text })) as 'sent' | 'waiting'
    },
    async read(a: Actor, id: string, lines = 120) {
      const s = find(a, id)
      if (!live.has(id)) return undefined
      return String(await ask('read', { target: targetOf(s), lines }))
    },
    end,
    /** Brings what this person typed to their agents into the journal. */
    learn: (a: Actor) =>
      learn(
        [...all.values()]
          .filter((s) => s.userId === a.user.id && s.workspaceId === a.workspaceId)
          .flatMap((s) => spoken(s) ?? [])
      ),
    async change(a: Actor, id: string, data: { name?: string | null; hidden?: boolean; seen?: true }) {
      const s = find(a, id)
      if (data.name !== undefined) s.name = data.name ? line(data.name, 200) : undefined
      if (data.hidden !== undefined) s.hidden = data.hidden || undefined
      if (data.seen && !live.has(id) && s.state === 'done') s.state = undefined
      await save(s)
      news()
      if (data.hidden) later(shelve(s))
      return view(s)
    },
    /** What Aibo still has to tell about the sessions it looks after. Said once. */
    async news(a: Actor, p: string) {
      const area = a.areaId ?? 'main'
      const fresh = [...all.values()].filter(
        (s) => s.news && s.userId === a.user.id && s.projectId === p && s.areaId === area
      )
      const told = fresh.map((s) => ({ ...view(s), news: s.news! }))
      // All at once, before anything waits: another window may ask at the same moment.
      for (const s of fresh) {
        s.news = undefined
        fetched.set(s.id, told.find((x) => x.id === s.id)!.news)
      }
      for (const s of fresh) await save(s)
      if (told.length) news()
      return told
    },
    /** They were told. One that nothing was ever said in has nothing else to stay for. */
    told(a: Actor, ids: string[]) {
      for (const id of ids) {
        const s = all.get(id)
        if (s?.userId === a.user.id && !s.used && !s.news && !s.asked && !live.has(id)) forget(id)
      }
      news()
    },
    /** They were fetched and never told. */
    async again(a: Actor, ids: string[]) {
      for (const id of ids) {
        const s = all.get(id)
        const last = fetched.get(id)
        if (!s || !last || s.userId !== a.user.id || s.news || s.asked) continue
        s.news = last
        await save(s)
      }
      news()
    },
    settled: () => learning.then(() => writing)
  }
  // The app may have gone off before it was done with a copy.
  later(
    (async () => {
      for (const s of [...all.values()]) await (s.copy?.away ? shelve(s) : settle(s))
    })()
  )
  return self
}

export async function installWorkSessions(ctx: Context) {
  const { app } = ctx
  const pc = pcOf(ctx)
  if (!pc) return
  const work = await build(ctx, pc)
  installed.set(ctx, work)
  app.addHook('onClose', async () => {
    installed.delete(ctx)
    await work.settled()
  })
  const root = '/api/workspaces/:workspaceId/sessions'
  const keys = z.object({ workspaceId: Id, id: Id.optional() })
  async function auth(req: Parameters<Context['security']['actor']>[0]) {
    const { workspaceId, id = '' } = keys.parse(req.params)
    const actor = await ctx.security.actor(req, workspaceId, req.method !== 'GET')
    if (!(await operator(ctx.db, actor))) fail(403, 'operator_only')
    return { actor, id }
  }
  app.get(root, async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    // Plain terminals are in the tabs of the window. A phone has no other place to find them.
    const { shells } = z.object({ shells: z.literal('1').optional() }).parse(req.query)
    return work.list((await auth(req)).actor, undefined, !!shells)
  })
  app.post(root, async (req) => {
    const { actor } = await auth(req)
    const choice = AgentChoice.extend({ projectId: Id }).parse(req.body)
    await ctx.security.actor(req, actor.workspaceId, true, choice.projectId)
    return work.add(actor, choice)
  })
  app.patch(root + '/:id', async (req) => {
    const { actor, id } = await auth(req)
    const data = z
      .strictObject({
        name: Label.nullable().optional(),
        hidden: z.boolean().optional(),
        seen: z.literal(true).optional()
      })
      .parse(req.body)
    return work.change(actor, id, data)
  })
  const Size = z.object({
    cols: z.coerce.number().int().min(20).max(400),
    rows: z.coerce.number().int().min(5).max(200)
  })
  const Look = Size.extend({ project: Id.optional(), area: Id.default('main') })
  const Touch = z.union([
    z.strictObject({ write: z.string().min(1).max(65536) }),
    z.strictObject({ ack: z.number().int().positive() }),
    z.strictObject({ seen: z.literal(true) }),
    z.strictObject({ size: Size })
  ])
  const coming = new WeakMap<object, { actor: Actor; id: string; look: z.infer<typeof Look> }>()
  app.get(
    root + '/:id/live',
    {
      websocket: true,
      preValidation: async (req) => {
        const { actor, id } = await auth(req)
        const look = Look.parse(req.query)
        if (look.project) await ctx.security.actor(req, actor.workspaceId, true, look.project)
        coming.set(req, { actor, id, look })
      }
    },
    (socket, req) => {
      const about = coming.get(req)
      if (!about) return socket.close(1008)
      const { actor, id, look } = about
      const { cols, rows, project, area } = look
      const tell = (event: Scene) => {
        if (socket.readyState !== socket.OPEN) return
        // Output waits at the session until the phone has shown what it got.
        socket.send(JSON.stringify(event))
        if (event.type !== 'ready' && event.type !== 'data') socket.close(1000)
      }
      const session = work.look(
        actor,
        id,
        { cols, rows },
        tell,
        project ? { projectId: project, areaId: area } : undefined
      )
      session.catch(() => tell({ type: 'error' }))
      // Whoever loses access loses the view, also in the middle of it.
      const check = setInterval(() => {
        void ctx.security.actor(req, actor.workspaceId, true).catch(() => socket.close(1008))
      }, 15000)
      const leave = () => {
        clearInterval(check)
        void session.then((touch) => touch({ leave: true })).catch(() => {})
      }
      socket.once('close', leave)
      socket.once('error', leave)
      socket.on('message', (raw, binary) => {
        let value: unknown
        try {
          value = binary ? undefined : JSON.parse(raw.toString())
        } catch {}
        const { data } = Touch.safeParse(value)
        if (!data) return socket.close(1008)
        void session.then((touch) => touch(data)).catch(() => {})
      })
    }
  )
  app.post(root + '/:id/bring', async (req) => {
    const { actor, id } = await auth(req)
    z.strictObject({}).parse(req.body ?? {})
    const s = work.get(actor, id)
    await ctx.security.actor(req, actor.workspaceId, true, s.projectId)
    return (await work.bring(actor, id)) ?? { files: [], behind: 0 }
  })
  app.delete(root + '/:id/bring', async (req, reply) => {
    const { actor, id } = await auth(req)
    await ctx.security.actor(req, actor.workspaceId, true, work.get(actor, id).projectId)
    const { merge } = z
      .strictObject({
        merge: z
          .string()
          .regex(/^[0-9a-f]{40,64}$/)
          .optional()
      })
      .parse(req.query)
    await work.takeBack(actor, id, merge)
    return reply.code(204).send()
  })
  app.post(root + '/:id/end', async (req) => {
    const { actor, id } = await auth(req)
    z.strictObject({}).parse(req.body ?? {})
    await work.end(actor, id)
    return { ok: true }
  })
}
