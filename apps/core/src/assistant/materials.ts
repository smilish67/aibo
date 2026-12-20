import type { BoardCard } from '@aibo/protocol'
import { z } from 'zod'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { projectText, type ProjectFile } from '../desk/files.ts'
import { scrub } from './model.ts'

const attachment = z.uuid()
const graphemes = new Intl.Segmenter('ko', { granularity: 'grapheme' })
const sensitiveName =
  /(?:^\.|[\\/\x00-\x1f]|(?:^|[._ -])(?:env|pem|keys?|p12|pfx|id_rsa|id_ed25519|netrc|npmrc|auth|kubeconfig|cookies?)(?:[._ -]|$)|secret|credential|password|passwd|token|api[-_ ]?key|private[-_ ]?key|service[-_ ]?account|비밀번호|인증키)/iu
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

export async function selectedMaterials(
  ctx: Context,
  a: Actor,
  p: string,
  cards: BoardCard[]
): Promise<BoardCard[]> {
  const result = cards.slice()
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
    if (sensitiveName.test(row.filename.normalize('NFKC').trim())) continue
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
