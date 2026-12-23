import { constants, lstat, open, realpath, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join, relative } from 'node:path'
import { imageType, messageFile } from '../work/attachments.ts'
import { list, visible } from '../work/common.ts'
import { keepProjectFile, readProjectFile, type ProjectFile } from '../desk/files.ts'
import { sql } from '../../db/connect.ts'
import { fail, type Actor, type Context } from '../contract.ts'
import { keyStore } from './materials.ts'

// Every file the person can open in the app, wherever it lies: on the canvas, at an issue, in a
// message, in the folder of the project. Aibo names one the same way in every tool.

export const largest = 48 * 1024 * 1024
const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
export type Found = {
  /** What it is called in other tools: its id, or its path in the folder. */
  ref: string
  name: string
  type: string
  size: number
  at?: string
  /** It hangs at a message of a room that not everybody can enter. */
  closed?: string
  message?: string
  channel?: { id: string; name: string }
  /** It belongs to the project already, so an issue can carry it as it is. */
  shared?: true
  /** It lies in the folder, where the agent has its own way to it. */
  own?: true
  /** Made to hold keys. Its content stays where it is. */
  locked?: true
  read: () => Promise<Buffer | undefined>
}
type Row = ProjectFile & {
  type: string
  at: string
  channel: string | null
  room: string | null
  kind: string | null
  message: string | null
}
const payload = (ctx: Context) =>
  ctx.db.dialect === 'pg' ? sql`b.payload_json::json` : sql`b.payload_json`

function rows(ctx: Context, a: Actor, p: string, where: ReturnType<typeof sql>) {
  return ctx.db.rows<Row>(sql`SELECT f.id,f.filename,f.storage_path,f.size_bytes,f.mime_type AS type,
    f.created_at AS at,c.id AS channel,c.name AS room,c.kind AS kind,m.id AS message
    FROM attachments f LEFT JOIN messages m ON m.id=f.message_id AND m.deleted_at IS NULL
    LEFT JOIN channels c ON c.id=m.channel_id
    WHERE f.workspace_id=${a.workspaceId} AND ${where} AND (
      (f.message_id IS NULL AND f.project_id=${p} AND (f.storage_path='project-' || f.id
        OR (f.storage_path='companion-' || f.id AND f.created_by=${a.user.id} AND EXISTS (
          SELECT 1 FROM board_cards b WHERE b.project_id=f.project_id AND b.created_by=f.created_by
          AND b.personal=1 AND b.card_type='material' AND b.removed_at IS NULL
          AND (${payload(ctx)} ->> 'attachmentId')=f.id))))
      OR (m.id IS NOT NULL AND ${visible(a)}))
    ORDER BY f.created_at DESC,f.id LIMIT 200`)
}
function found(ctx: Context, row: Row): Found {
  const { channel, room, kind } = row
  return {
    ref: row.id,
    name: row.filename,
    type: row.type,
    size: Number(row.size_bytes),
    at: row.at,
    ...(channel
      ? {
          channel: { id: channel, name: room ?? '' },
          message: row.message!,
          ...(kind === 'public' ? {} : { closed: room ?? '' })
        }
      : row.storage_path.startsWith('project-')
        ? { shared: true as const }
        : {}),
    ...(keyStore.test(row.filename.normalize('NFKC').trim()) ? { locked: true as const } : {}),
    read: () =>
      channel ? messageFile(ctx, channel, row.id) : readProjectFile(ctx, row).catch(() => undefined)
  }
}

/** The place in the folder, never one outside of it. */
async function inside(folder: string, path: string) {
  const root = await realpath(folder)
  const near = relative(root, join(root, isAbsolute(path) ? relative(root, path) : path))
  if (!near || near.startsWith('..') || isAbsolute(near)) fail(400, 'outside_folder')
  return { root, near }
}
async function inFolder(folder: string, path: string): Promise<Found | undefined> {
  const place = await inside(folder, path).catch(() => undefined)
  if (!place) return
  const file = await realpath(join(place.root, place.near)).catch(() => undefined)
  if (!file) return
  const near = relative(place.root, file)
  if (!near || near.startsWith('..') || isAbsolute(near)) return
  // A pipe would keep everybody waiting for somebody who writes into it.
  if (!(await lstat(file).catch(() => undefined))?.isFile()) return
  const handle = await open(file, flags).catch(() => undefined)
  if (!handle) return
  try {
    const info = await handle.stat()
    if (!info.isFile()) return
    const head = Buffer.alloc(Math.min(info.size, 16))
    await handle.read(head, 0, head.length, 0)
    const image = imageType(head)
    return {
      ref: near.replaceAll('\\', '/'),
      name: basename(file),
      type: head.toString('latin1', 0, 5) === '%PDF-' ? 'application/pdf' : image,
      size: info.size,
      own: true,
      ...(near.split(/[\\/]/).some((part) => keyStore.test(part) || part === '.ssh' || part === '.git')
        ? { locked: true as const }
        : {}),
      async read() {
        const again = await open(file, flags).catch(() => undefined)
        try {
          // The same file as before, and not something else that was put in its place.
          const now = await again?.stat()
          if (!now?.isFile() || now.ino !== info.ino || now.dev !== info.dev || now.size > largest)
            return
          const data = Buffer.alloc(now.size)
          let length = 0
          while (length < data.length) {
            const { bytesRead } = await again!.read(data, length, data.length - length, length)
            if (!bytesRead) break
            length += bytesRead
          }
          return data.subarray(0, length)
        } finally {
          await again?.close()
        }
      }
    }
  } finally {
    await handle.close()
  }
}

/** One file by its id, by the card it lies on, or by its path in the folder of the project. */
export async function fileBy(
  ctx: Context,
  a: Actor,
  p: string,
  folder: string | undefined,
  ref: string
) {
  const card = await ctx.db.one<{
    file: string | null
  }>(sql`SELECT ${payload(ctx)} ->> 'attachmentId' AS file
    FROM board_cards b WHERE b.id=${ref} AND b.project_id=${p} AND b.card_type='material'
    AND b.removed_at IS NULL AND (b.personal=0 OR b.created_by=${a.user.id})`)
  const [row] = await rows(ctx, a, p, sql`f.id=${card?.file ?? ref}`)
  if (row) return found(ctx, row)
  return card || !folder ? undefined : inFolder(folder, ref)
}

/** The files among some cards of the canvas. */
export async function filesOn(ctx: Context, a: Actor, p: string, cards: string[]) {
  if (!cards.length) return []
  const rows = await ctx.db.rows<{ id: string }>(sql`SELECT b.id FROM board_cards b
    WHERE b.id IN (${list(cards.slice(0, 8))}) AND b.project_id=${p} AND b.card_type='material'
    AND b.removed_at IS NULL AND (b.personal=0 OR b.created_by=${a.user.id})
    AND (${payload(ctx)} ->> 'attachmentId') IS NOT NULL`)
  return cards.filter((id) => rows.some((row) => row.id === id))
}

/** Uploads and everything that hangs at issues and messages, latest first, with where it is. */
export async function filesNamed(ctx: Context, a: Actor, p: string, name = '') {
  const like = '%' + name.replace(/[!%_]/g, '!$&') + '%'
  const all = (await rows(ctx, a, p, sql`lower(f.filename) LIKE lower(${like}) ESCAPE '!'`)).map((row) =>
    found(ctx, row)
  )
  if (!all.length) return []
  const cards = new Map(
    (
      await ctx.db.rows<{ id: string; file: string; personal: number }>(sql`SELECT b.id,b.personal,
        ${payload(ctx)} ->> 'attachmentId' AS file FROM board_cards b
        WHERE b.project_id=${p} AND b.card_type='material' AND b.removed_at IS NULL
        AND (b.personal=0 OR b.created_by=${a.user.id})
        AND (${payload(ctx)} ->> 'attachmentId') IN (${list(all.map((f) => f.ref))})`)
    ).map((card) => [card.file, card])
  )
  const issues = new Map<string, { id: string; key: string }[]>()
  for (const row of await ctx.db.rows<{ id: string; key: string; links: string }>(
    sql`SELECT i.id,i.issue_key AS "key",d.links_json AS links FROM active_issues i
      JOIN issue_details d ON d.issue_id=i.id WHERE i.project_id=${p} AND d.links_json LIKE '%"filename"%'`
  ))
    for (const file of JSON.parse(row.links) as (string | { id: string })[])
      if (typeof file !== 'string')
        issues.set(file.id, [...(issues.get(file.id) ?? []), { id: row.id, key: row.key }])
  const pages = new Set(
    (
      await ctx.db.rows<{ id: string }>(
        sql`SELECT attachment_id AS id FROM document_assets WHERE project_id=${p}`
      )
    ).map((row) => row.id)
  )
  return all
    .map((file) => ({
      file,
      card: cards.get(file.ref),
      issues: issues.get(file.ref) ?? [],
      document: pages.has(file.ref)
    }))
    .filter((f) => f.file.channel || f.card || f.issues.length || f.document)
}
export type Placed = Awaited<ReturnType<typeof filesNamed>>[number]

/** The same file as one of the project, so that others who see the issue can open it too. */
export async function sharedFile(ctx: Context, a: Actor, p: string, file: Found) {
  if (file.shared) return { id: file.ref, filename: file.name, copied: false }
  const bytes = await file.read()
  if (!bytes) return fail(404, 'file_not_found')
  return { ...(await keepProjectFile(ctx, a, p, file.name, bytes)), copied: true }
}

/** Lays a copy into the folder of the project. What is there already is never written over. */
export async function saveInFolder(folder: string, path: string, bytes: Buffer) {
  const { root, near } = await inside(folder, path)
  const parent = await realpath(join(root, near, '..')).catch(() => fail(404, 'folder_missing'))
  if (parent !== root && relative(root, parent).startsWith('..')) fail(400, 'outside_folder')
  await writeFile(join(parent, basename(near)), bytes, { flag: 'wx' }).catch((error) =>
    error.code === 'EEXIST' ? fail(409, 'file_exists') : fail(400, 'not_writable')
  )
  return near.replaceAll('\\', '/')
}
