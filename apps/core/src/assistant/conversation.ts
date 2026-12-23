import { randomUUID } from 'node:crypto'
import { constants, lstat, mkdir, open, rename, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Id, type AssistantLink } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { access, projectRoot } from '../desk/access.ts'
import { visibleCard } from '../desk/board.ts'
import { digest, nonce } from '../security/identity.ts'
import type { Answer } from './grounding.ts'
import type { Trail } from './works.ts'
import { scrub } from './model.ts'
import { forbidden } from '../arcadia/vault.ts'
import type { Dialogue } from './model.ts'
import { profileDevice } from './preferences.ts'
import { scopeProof, visibility, type ScopeProof, type Settings } from './source-history.ts'

// A display cache independent of Arcadia and of the model's working memory.
const limit = 100
const maxBytes = 2 * 1024 * 1024
const pointer = z.strictObject({ kind: z.enum(['report', 'board', 'issue', 'document']), id: Id })
const isoDay = z.iso.date()
const base = { id: Id, link: pointer.optional() }
const kind = z.enum(['search', 'page', 'read', 'edit', 'run', 'app', 'hand'])
const trail = z.strictObject({
  steps: z
    .array(z.strictObject({ kind, label: z.string().max(400), failed: z.literal(true).optional() }))
    .max(40),
  pages: z.array(z.strictObject({ url: z.string().max(4096), title: z.string().max(400) })).max(24),
  files: z
    .array(z.strictObject({ path: z.string().max(4096), added: z.int(), removed: z.int() }))
    .max(200)
})
const turn = z.discriminatedUnion('restricted', [
  z.strictObject({ ...base, restricted: z.literal(true) }),
  z.strictObject({
    ...base,
    restricted: z.literal(false),
    access: scopeProof.optional(),
    prompt: z.string().max(32768),
    text: z.string().max(64000),
    /** What Aibo did for this answer. */
    trail: trail.optional()
  })
])
type Turn = z.infer<typeof turn>
const file = z.strictObject({ scope: z.string(), turns: z.array(turn).max(limit) })

// Apply the client offline queue's credential precautions before any clipping.
// No part of either message is retained when one side may contain a secret.
function sensitive(value: string) {
  const normalized = value
    .replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, ' ')
  // A due date is ordinary project context. Discard only complete calendar
  // days for the separated-digit check, never OTPs or invalid date strings.
  const numbers = normalized.replace(/(?<![\d.-])\d{4}-\d{2}-\d{2}(?!\d|[.-]\d)/g, (match) =>
    isoDay.safeParse(match).success ? ' [day] ' : match
  )
  return (
    scrub(normalized) !== normalized ||
    /(?:\p{Nd}[\s.-]*){6}|(?:^|[^\w-])[\w-]{43}(?![\w-])/u.test(numbers) ||
    /비밀\s*(?:번호|키)|암호|인증\s*(?:번호|코드|키)|토큰|일회용\s*번호|비번|패스워드/u.test(
      normalized
    ) ||
    /password|passwd|passphrase|passcode|secret|token\b|bearer\b|authorization\b|cookie\s*[:=]|(?:api|access|private)[ _-]?key|\b(?:otp|totp|2fa|mfa)\b|-----BEGIN/iu.test(
      normalized
    ) ||
    /\b(?:sk|gh[pousr]|xox[baprs])[-_][\w-]+|github_pat_|AKIA[A-Z\d]{16}|AIza[\w-]{35}|eyJ[\w-]+\.[\w-]+\./iu.test(
      normalized
    ) ||
    /:\/\/[^\s/]*@|[?&#](?:code|key|auth|sig|signature|session(?:id)?|x-amz-signature)=/iu.test(
      normalized
    )
  )
}

function safeId(id: string) {
  return (
    Id.safeParse(id).success && (/^(?:(?:out-)?turn|companion)-[a-f0-9]{64}$/.test(id) || !sensitive(id))
  )
}

type Input = {
  id: string
  prompt: string
  reply: Answer
  restricted: boolean
  access?: ScopeProof
  own?: boolean
  trail?: Trail
}
function receipt(
  projectId: string,
  { id, prompt, reply, restricted, access, own, trail: steps }: Input
): Turn {
  // The owner's own PC keeps its conversation readable. Only real credentials
  // are left out, not every number or every mention of a channel.
  const hidden = own
    ? forbidden(prompt + '\n' + reply.text)
    : restricted ||
      !!reply.anchorId ||
      (!access?.discussions.length &&
        (!!reply.target?.channelId ||
          reply.target?.tabId === 'channels' ||
          reply.links?.some((l) => l.kind === 'channel' || l.kind === 'thread'))) ||
      (access !== undefined && (!scopeProof.safeParse(access).success || reply.text.length > 350)) ||
      sensitive(prompt) ||
      sensitive(reply.text)
  const first = reply.links?.[0]
  // Never turn a list into a pointer to an arbitrary item after reload.
  let link: z.output<typeof pointer> | undefined
  if (first && projectId && 'id' in first && first.id && safeId(first.id)) {
    if (first.kind === 'report' && first.projectId === projectId)
      link = { kind: first.kind, id: first.id }
    if (
      !hidden &&
      reply.links?.length === 1 &&
      (first.kind === 'issue' ||
        ((first.kind === 'board' || first.kind === 'document') && first.projectId === projectId))
    )
      link = { kind: first.kind, id: first.id }
  }
  return hidden
    ? { id, restricted: true, link }
    : {
        id,
        restricted: false,
        access,
        prompt: prompt.slice(0, 32768),
        text: reply.text.slice(0, 64000),
        link,
        // A step can name a command. It follows the same rule as the words.
        trail:
          own && steps && !forbidden(JSON.stringify(steps)) ? trail.safeParse(steps).data : undefined
      }
}

// Serialize read/modify/replace and clear within the Core process. Only opaque
// filenames ever reach the filesystem, even for user-selected project areas.
const writers = new Map<string, Promise<void>>()
async function storage<T>(
  ctx: Context,
  a: Actor,
  p: string,
  job: (path: string, scope: string) => Promise<T>
) {
  // Restoring a local-only account rotates its session and device ID. The
  // native profile is already authenticated by the OS-protected PC key.
  // Do not reuse the previous auth session or expand ordinary web scopes.
  const scope = digest(
    JSON.stringify([
      a.workspaceId,
      a.user.id,
      await profileDevice(ctx, a),
      p,
      p ? (a.areaId ?? 'main') : null
    ])
  )
  const root = resolve(ctx.dataRoot)
  const dir = join(root, 'conversations')
  const path = join(dir, scope + '.json')
  const run = (writers.get(path) ?? Promise.resolve()).then(async () => {
    await mkdir(root, { recursive: true, mode: 0o700 })
    if (!(await lstat(root)).isDirectory()) fail(403, 'invalid_directory')
    await mkdir(dir, { mode: 0o700 }).catch((e) => {
      if (e.code !== 'EEXIST') throw e
    })
    if (!(await lstat(dir)).isDirectory()) fail(403, 'invalid_directory')
    return job(path, scope)
  })
  const tail = run.then(
    () => {},
    () => {}
  )
  writers.set(path, tail)
  try {
    return await run
  } finally {
    if (writers.get(path) === tail) writers.delete(path)
  }
}

async function regular(path: string) {
  const info = await lstat(path).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (info && (!info.isFile() || info.nlink !== 1)) fail(403, 'invalid_file')
  return info
}

async function read(path: string, scope: string): Promise<Turn[]> {
  const info = await regular(path)
  if (!info) return []
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await fd.stat()
    if (!stat.isFile() || stat.nlink !== 1 || stat.dev !== info.dev || stat.ino !== info.ino)
      fail(403, 'invalid_file')
    if (stat.size > maxBytes) fail(422, 'invalid_size')
    const bytes = Buffer.alloc(stat.size)
    if ((await fd.read(bytes, 0, bytes.length, 0)).bytesRead !== bytes.length) fail(422, 'short_read')
    const parsed = file.parse(JSON.parse(bytes.toString('utf8')))
    if (parsed.scope !== scope) fail(403, 'invalid_scope')
    return parsed.turns
  } finally {
    await fd.close()
  }
}

export async function saveTurn(
  ctx: Context,
  actor: Actor,
  projectId: string,
  data: Input,
  signal?: AbortSignal
): Promise<void> {
  if (!safeId(data.id)) return
  const item = receipt(projectId, data)
  await storage(ctx, actor, projectId, async (path, scope) => {
    signal?.throwIfAborted()
    const previous = await read(path, scope)
    if (previous.some((t) => t.id === item.id)) return
    await replace(path, scope, [...previous, item])
  })
}

/** Was this request answered before? A phone that lost its connection may send it again. */
export async function answered(ctx: Context, a: Actor, p: string, id: string) {
  const rows = await storage(ctx, a, p, read).catch(() => [])
  return rows.some((t) => t.id === id)
}

/** What was said before this process started, for a new agent session. */
export async function earlierTurns(ctx: Context, a: Actor, p: string): Promise<Dialogue['history']> {
  const rows = await storage(ctx, a, p, read).catch(() => [])
  return rows.slice(-4).flatMap((t) =>
    t.restricted || t.access
      ? []
      : [
          // Without a prompt Aibo spoke up on its own.
          ...(t.prompt ? [{ role: 'user' as const, content: t.prompt }] : []),
          { role: 'assistant' as const, content: t.text }
        ]
  )
}

async function replace(path: string, scope: string, rows: Turn[]) {
  const turns = rows.slice(-limit)
  let bytes = Buffer.byteLength(JSON.stringify({ scope, turns }))
  while (bytes > maxBytes) bytes -= Buffer.byteLength(JSON.stringify(turns.shift()!)) + 1
  const tmp = path + '.' + randomUUID()
  const fd = await open(tmp, 'wx', 0o600)
  try {
    try {
      await fd.writeFile(JSON.stringify({ scope, turns }))
      await fd.sync()
    } finally {
      await fd.close()
    }
    await rename(tmp, path)
  } catch (e) {
    await unlink(tmp).catch(() => {})
    throw e
  }
}

async function display(ctx: Context, actor: Actor, projectId: string, turns: Turn[]) {
  const ids = turns.flatMap((t) => (t.link && t.link.kind !== 'issue' ? [sql`${t.link.id}`] : []))
  const keys = turns.flatMap((t) =>
    !t.restricted && t.link?.kind === 'issue' ? [sql`${t.link.id}`] : []
  )
  const issues =
    projectId && keys.length
      ? await ctx.db.rows<{ id: string; issue_key: string }>(
          sql`SELECT i.id,i.issue_key FROM active_issues i LEFT JOIN issue_details d ON d.issue_id=i.id
      WHERE i.project_id=${projectId} AND d.archived_at IS NULL AND i.id IN (${sql.join(keys, sql`,`)})`
        )
      : []
  const labels = new Map(issues.map((row) => [row.id, row.issue_key]))
  const rows =
    projectId && ids.length
      ? await ctx.db.rows<{ id: string; card_type: string; default_mode: 'page' | 'edgeless' | null }>(
          sql`SELECT b.id,b.card_type,d.default_mode FROM board_cards b LEFT JOIN project_documents d ON b.id=d.card_id
      WHERE b.project_id=${projectId} AND b.removed_at IS NULL AND d.archived_at IS NULL
      AND ${visibleCard(actor)} AND b.id IN (${sql.join(ids, sql`,`)})`
        )
      : []
  const cards = new Map(rows.map((row) => [row.id, row]))
  return turns.map(({ link, ...data }) => {
    if (!link || (data.restricted && link.kind !== 'report')) return data
    if (link.kind === 'issue') {
      const label = labels.get(link.id)
      return label ? { ...data, links: [{ kind: 'issue' as const, id: link.id, label }] } : data
    }
    const card = cards.get(link.id)
    if (!card || (link.kind === 'report' && (card.card_type !== 'artifact' || card.default_mode)))
      return data
    if (link.kind === 'document')
      return card.default_mode
        ? { ...data, links: [{ ...link, projectId, mode: card.default_mode, label: '문서 열기' }] }
        : data
    const result: AssistantLink = {
      ...link,
      projectId,
      label: link.kind === 'report' ? '보고서 열기' : '보드에서 보기'
    }
    return { ...data, links: [result] }
  })
}

// The same checks protect GET and undo. Never write a revoked result back to
// disk, and retain the proof for future reads of results that are still visible.
async function checked(
  ctx: Context,
  actor: Actor,
  projectId: string,
  turns: Turn[],
  settings?: Settings
) {
  const visible = visibility(ctx, actor, projectId, settings)
  const allowed: Turn[] = []
  for (const item of turns) {
    if (item.restricted || !item.access) allowed.push(item)
    else {
      const { access, ...text } = item
      allowed.push((await visible(access)) ? text : { id: item.id, restricted: true, link: item.link })
    }
  }
  return display(ctx, actor, projectId, allowed)
}

// Corrupt regular files remain removable. Filesystem and link checks still apply.
async function readForClear(path: string, scope: string) {
  try {
    return await read(path, scope)
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) return []
    if (
      error instanceof Error &&
      'code' in error &&
      ['invalid_scope', 'invalid_size', 'short_read'].includes(String(error.code))
    )
      return []
    throw error
  }
}

const lifetime = 12_000
type Undo = {
  device: string
  hash: string
  turns: Turn[]
  expires: number
  timer: NodeJS.Timeout
}

export function installConversation(
  ctx: Context,
  onClear?: (actor: Actor, p: string) => void,
  settings?: Settings
): void {
  // Per Core instance, one entry per storage scope, at most eight 2 MiB files.
  const pending = new Map<string, Undo>()
  function discard(scope: string) {
    clearTimeout(pending.get(scope)?.timer)
    pending.delete(scope)
  }
  ctx.app.addHook('onClose', async () => {
    for (const scope of pending.keys()) discard(scope)
  })
  for (const project of [false, true]) {
    ctx.app.route({
      method: ['GET', 'DELETE', 'POST'],
      url: (project ? projectRoot : '/api/workspaces/:workspaceId') + '/conversation',
      async handler(req, res) {
        res.header('Cache-Control', 'no-store')
        const { workspaceId } = z.object({ workspaceId: Id }).parse(req.params)
        if (!project) z.strictObject({}).parse(req.query)
        const { actor, projectId } = project
          ? await access(ctx, req)
          : { actor: await ctx.security.actor(req, workspaceId, true), projectId: '' }
        if (actor.role === 'guest') fail(403, 'forbidden')
        const expected = req.headers['x-aibo-device']
        if (expected !== undefined && expected !== actor.deviceId) fail(401, 'unauthenticated')
        if (req.method === 'DELETE') {
          const undo = z.strictObject({ undo: z.literal(true) }).safeParse(req.body).success
          if (undo && !expected) fail(401, 'unauthenticated')
          return storage(ctx, actor, projectId, async (path, scope) => {
            const turns = undo ? await readForClear(path, scope) : []
            if (await regular(path)) await unlink(path)
            discard(scope)
            onClear?.(actor, projectId)
            if (!turns.length) return { cleared: true }
            if (pending.size >= 8) discard(pending.keys().next().value!)
            const undoToken = nonce()
            pending.set(scope, {
              device: actor.deviceId,
              hash: digest(undoToken),
              turns,
              expires: Date.now() + lifetime,
              timer: setTimeout(() => discard(scope), lifetime).unref()
            })
            return { cleared: true, undoToken, undoMs: lifetime }
          })
        }
        if (req.method === 'POST') {
          if (!expected) fail(401, 'unauthenticated')
          const { undoToken } = z.strictObject({ undoToken: z.string().length(43) }).parse(req.body)
          return storage(ctx, actor, projectId, async (path, scope) => {
            const entry = pending.get(scope)
            if (
              !entry ||
              entry.device !== actor.deviceId ||
              entry.hash !== digest(undoToken) ||
              entry.expires <= Date.now()
            )
              fail(410, 'undo_unavailable')
            const current = await read(path, scope)
            const ids = new Set(current.map((item) => item.id))
            const previous = entry.turns.filter((item) => !ids.has(item.id))
            const allowed = await checked(ctx, actor, projectId, previous, settings)
            const restored = previous.map((item, index): Turn => {
              const result = allowed[index]
              if ((!item.restricted && result.restricted) || (item.link && !('links' in result)))
                return { id: item.id, restricted: true }
              return item
            })
            if (pending.get(scope) !== entry || entry.expires <= Date.now())
              fail(410, 'undo_unavailable')
            await replace(path, scope, [...restored, ...current])
            discard(scope)
            return { restored: true }
          })
        }
        const turns = await storage(ctx, actor, projectId, read)
        return checked(ctx, actor, projectId, turns, settings)
      }
    })
  }
}
