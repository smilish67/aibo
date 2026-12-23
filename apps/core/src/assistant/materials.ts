import type { BoardCard } from '@aibo/protocol'
import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import { board, visibleCard } from '../desk/board.ts'
import { sql, type Query } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { projectText, readProjectFile, type ProjectFile } from '../desk/files.ts'
import type { AgentFile } from '../desktop/agents/session.ts'
import { scrub } from './model.ts'

const attachment = z.uuid()
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' })
/** A file that exists to hold keys. One that is only about passwords is work like any other. */
export const keyStore =
  /[\\/\x00-\x1f]|^\.?env(?!\.(?:example|sample|template)$)(?:\.|$)|\.(?:pem|p12|pfx|jks|keystore|ppk|kdbx|key)$|^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?(?:\.(?!pub$)[^.]*)?$|^\.?(?:netrc|npmrc|pypirc|pgpass|htpasswd|kubeconfig)$|^(?:credentials?|secrets?|cookies?|tokens?|api[-_]?keys?)(?:\.(?:json|ya?ml|toml|txt|ini|env|csv))?$|service[-_ ]?account.*\.json$/iu
const privateData =
  /-----BEGIN [^-]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-[a-zA-Z0-9_-]{12}|AKIA[A-Z0-9]{16})/u

// These lines only belong to the authorized, transient selection. Do not
// serialize another field into a card, log, wire payload or model request.
const reviewLines = new WeakMap<BoardCard, string>()
export const localLines = (card: BoardCard) => reviewLines.get(card)

function excerpt(text: string, partial: boolean) {
  if (privateData.test(text)) return
  // A complete UTF-8 code point can still be part of a longer emoji or syllable.
  if (partial) {
    const last = graphemes.segment(text).containing(text.length - 1)
    text = text.slice(0, last?.index ?? 0).replace(/\d{1,6}$/, '')
  }
  // Scrub before truncating so even a value crossing the excerpt boundary is masked.
  // Preserve list and paragraph boundaries for local Markdown reviews.
  const clean = scrub(text)
    .replace(/\r\n?/gu, '\n')
    .replace(/[^\S\n]+/gu, ' ')
    .trim()
  let end = 0
  for (const { segment } of graphemes.segment(clean)) {
    if (end + segment.length > 800) break
    end += segment.length
  }
  return clean.slice(0, end).trimEnd()
}

const looked = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].map((type) => sql`${type}`)
const wholeLimit = 16 * 1024 * 1024
export type Handed = AgentFile & { card: string }
/** Pictures and PDF files among the cards the person hands over, for a model that can look at them.
 * One that is too large, or has a name that speaks of secrets, comes without its content. */
export async function handedOver(ctx: Context, a: Actor, p: string, ids: string[]) {
  const found: (Omit<Handed, 'data'> & { data?: Buffer })[] = []
  const wanted = [...new Set(ids)].slice(0, 24)
  if (a.role !== 'owner' || !p || !wanted.length) return found
  const payload = ctx.db.dialect === 'pg' ? sql`b.payload_json::json` : sql`b.payload_json`
  const rows = await ctx.db.rows<ProjectFile & { card: string; type: string }>(sql`
    SELECT b.id AS card,f.id,f.filename,f.storage_path,f.size_bytes,f.mime_type AS type
    FROM board_cards b
    JOIN projects p ON p.id=b.project_id AND p.archived_at IS NULL
    JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=${a.user.id}
    JOIN attachments f ON f.id=(${payload} ->> 'attachmentId') AND f.workspace_id=p.workspace_id
      AND f.project_id=p.id AND f.message_id IS NULL
    WHERE b.id IN (${sql.join(
      wanted.map((id) => sql`${id}`),
      sql`,`
    )})
      AND p.id=${p} AND p.workspace_id=${a.workspaceId} AND m.role='owner'
      AND b.card_type='material' AND b.removed_at IS NULL
      AND f.mime_type IN (${sql.join(looked, sql`,`)})
      AND ((b.personal=0 AND f.storage_path='project-' || f.id)
        OR (b.personal=1 AND b.created_by=m.user_id AND f.created_by=m.user_id AND f.storage_path='companion-' || f.id))`)
  rows.sort((x, y) => wanted.indexOf(x.card) - wanted.indexOf(y.card))
  let left = wholeLimit
  for (const row of rows) {
    const size = Number(row.size_bytes)
    const name = row.filename.normalize('NFKC').trim()
    const data =
      size <= left && !keyStore.test(name)
        ? await readProjectFile(ctx, row).catch(() => undefined)
        : undefined
    if (data) left -= size
    found.push({ card: row.card, name: scrub(name).slice(0, 120), type: row.type, data })
  }
  return found
}

export async function selectedMaterials(
  ctx: Context,
  a: Actor,
  p: string,
  cards: BoardCard[]
): Promise<BoardCard[]> {
  const result = cards.slice()
  // A live card in the user's board has the original title, including text
  // copied from a discussion. Model inputs get a separate, current projection.
  const live = cards.flatMap((c) =>
    c.projectId === p &&
    c.cardType === 'live_ref' &&
    c.payload.refType === 'issue' &&
    typeof c.payload.refId === 'string'
      ? [sql`${c.payload.refId}`]
      : []
  )
  if (live.length) {
    const rows = await ctx.db.rows<{ id: string; issue_key: string }>(
      sql`SELECT i.id,i.issue_key FROM active_issues i
        WHERE i.project_id=${p} AND i.id IN (${sql.join(live, sql`,`)})
        AND EXISTS (SELECT 1 FROM messages WHERE linked_issue_id=i.id)`
    )
    const promoted = new Map(rows.map((row) => [row.id, row.issue_key]))
    for (const [index, card] of cards.entries()) {
      if (card.cardType !== 'live_ref' || card.payload.refType !== 'issue') continue
      const refId = String(card.payload.refId)
      const title = promoted.get(refId)
      if (title) result[index] = { ...card, payload: { refType: 'issue', refId, title } }
    }
  }
  if (a.role !== 'owner') return result

  // Limit both the query and disk reads (24 × 8 KiB), preserving selection order.
  const selected = []
  for (const [index, card] of cards.entries()) {
    if (card.projectId !== p || card.cardType !== 'material') continue
    const id = attachment.safeParse(card.payload.attachmentId)
    if (!id.success) continue
    selected.push(
      sql`(CAST(${index} AS INTEGER),${card.id},${id.data},CAST(${card.personal ? 1 : 0} AS INTEGER))`
    )
    if (selected.length === 24) break
  }
  if (!selected.length) return result

  const rows = await ctx.db.rows<ProjectFile & { slot: number; payload_json: string }>(sql`
    WITH selected(slot,card_id,file_id,personal) AS (VALUES ${sql.join(selected, sql`,`)})
    SELECT s.slot,b.payload_json,f.id,f.filename,f.storage_path,f.size_bytes
    FROM selected s
    JOIN board_cards b ON b.id=s.card_id AND b.card_type='material' AND b.removed_at IS NULL AND b.personal=s.personal
    JOIN projects p ON p.id=b.project_id AND p.archived_at IS NULL
    JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=${a.user.id}
    JOIN attachments f ON f.id=s.file_id AND f.workspace_id=p.workspace_id AND f.project_id=p.id
    WHERE p.id=${p} AND p.workspace_id=${a.workspaceId} AND m.role='owner'
      AND f.message_id IS NULL AND f.mime_type='text/plain'
      AND ((b.personal=0 AND f.storage_path='project-' || f.id)
        OR (b.personal=1 AND b.created_by=m.user_id AND f.created_by=m.user_id AND f.storage_path='companion-' || f.id))`)
  for (const row of rows) {
    if (keyStore.test(row.filename.normalize('NFKC').trim())) continue
    if (JSON.parse(row.payload_json)?.attachmentId !== row.id) continue
    const source = await projectText(ctx, row)
    const lines = source && excerpt(source.text, source.partial)
    if (!lines) continue
    const content = lines.replace(/\s+/gu, ' ')
    const card = cards[row.slot]
    const { summary, text: note } = card.payload
    const prior = typeof summary === 'string' && summary.trim() ? summary : note
    // summary() reads the first 900 units. Keep the excerpt intact even with a long note.
    let merged = content
    if (typeof prior === 'string' && prior.trim()) {
      merged = prior.length + 1 + content.length <= 900 ? prior + '\n' + content : content + '\n' + prior
    }
    result[row.slot] = { ...card, payload: { ...card.payload, summary: merged } }
    reviewLines.set(result[row.slot], lines)
  }
  return result
}

export class StaleReview extends Error {}

// A consent prompt can outlive a selection. Resolve only the requested rows,
// including their current live links and text attachments. Never substitute a
// newer version that the user did not see in the original turn.
export async function checkMaterials(ctx: Context, a: Actor, p: string, cards: BoardCard[]) {
  if (!cards.length) return
  const rows = await board(
    ctx,
    a,
    p,
    false,
    cards.map((c) => c.id)
  )
  const current = new Map((await selectedMaterials(ctx, a, p, rows)).map((c) => [c.id, c]))
  for (const card of cards) {
    const latest = current.get(card.id)
    if (
      !latest ||
      latest.revision !== card.revision ||
      latest.personal !== card.personal ||
      latest.cardType !== card.cardType ||
      !isDeepStrictEqual(latest.payload, card.payload) ||
      localLines(latest) !== localLines(card)
    )
      throw new StaleReview()
  }
}

export async function checkRevisions(tx: Query, a: Actor, p: string, cards: BoardCard[]) {
  for (const card of cards) {
    if (
      !(await tx.one(sql`SELECT b.id FROM board_cards b LEFT JOIN project_documents d ON d.card_id=b.id
      WHERE b.id=${card.id} AND b.project_id=${p} AND b.revision=${card.revision} AND b.removed_at IS NULL
      AND b.personal=${card.personal ? 1 : 0} AND d.archived_at IS NULL AND ${visibleCard(a)}`))
    )
      throw new StaleReview()
  }
}
