import type { BoardCard } from '@aibo/protocol'
import { z } from 'zod'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { board } from '../desk/board.ts'
import type { Answer } from './grounding.ts'
import { localLines, selectedMaterials } from './materials.ts'
import { scrub } from './model.ts'

const request = z.strictObject({
  action: z.enum(['list', 'open', 'read']),
  name: z
    .string()
    .min(1)
    .max(510)
    .refine((s) => !!s.trim() && !/[\\/\x00-\x1f\x7f]/u.test(s))
    .optional(),
  index: z.number().int().positive().optional()
})
export type FileRequest = z.infer<typeof request>

const limit = 12 // Same ordinals as the companion's show tool.
const unavailable = () => ({
  text: tr('There is no file I can look at now. Choose one on the board or attach it here.')
})
type Row = { id: string; attachment: string; filename: string; revision: number }

// A board title is editable. Resolve names only from live upload records, including
// for list/open where selectedMaterials does not need to touch the file contents.
async function uploads(ctx: Context, a: Actor, p: string) {
  const payload = ctx.db.dialect === 'pg' ? sql`b.payload_json::json` : sql`b.payload_json`
  const area = a.areaId ?? 'main'
  const rows = await ctx.db.rows<Row>(sql`
    SELECT b.id,b.revision,f.id AS attachment,f.filename
    FROM projects p
    JOIN workspace_members m ON m.workspace_id=p.workspace_id AND m.user_id=${a.user.id}
    JOIN board_cards b ON b.project_id=p.id AND b.card_type='material' AND b.removed_at IS NULL
    JOIN attachments f ON f.project_id=p.id AND f.workspace_id=p.workspace_id
      AND f.message_id IS NULL AND f.id=(${payload} ->> 'attachmentId')
    WHERE p.id=${p} AND p.workspace_id=${a.workspaceId} AND p.archived_at IS NULL AND m.role=${a.role}
      AND (${area}='main' OR EXISTS (SELECT 1 FROM project_areas r
        WHERE r.project_id=p.id AND r.user_id=m.user_id AND r.id=${area}))
      AND ((b.personal=0 AND f.storage_path='project-' || f.id)
        OR (b.personal=1 AND b.created_by=m.user_id AND f.created_by=m.user_id
          AND f.storage_path='companion-' || f.id))`)
  return new Map(rows.map((row) => [row.id, row]))
}

export async function fileAction(
  ctx: Context,
  a: Actor,
  p: string,
  input: FileRequest,
  selected: string[],
  respond?: (answer: Answer, excerpt: string[], sources: BoardCard[]) => Promise<Answer>
): Promise<Answer> {
  const parsed = request.safeParse(input)
  if (!parsed.success) return { text: tr('Check the name of the file or its number in the list.') }
  if (!p || a.role === 'guest') return unavailable()
  const { action, name, index } = parsed.data
  const rows = await uploads(ctx, a, p)
  if (!rows.size) return unavailable()
  const cards = new Map((await board(ctx, a, p)).map((c) => [c.id, c]))
  const files: { card: BoardCard; filename: string }[] = []
  // Mixed selections may include notes. Never expand a stale selection to the board.
  for (const id of selected.length ? new Set(selected) : cards.keys()) {
    const card = cards.get(id)
    if (!card) return unavailable()
    if (card.cardType !== 'material' || card.payload.attachmentId === undefined) continue
    const row = rows.get(id)
    if (!row || row.attachment !== card.payload.attachmentId || row.revision !== card.revision) {
      if (selected.length) return unavailable()
      continue
    }
    if (name === undefined || row.filename.normalize() === name.normalize())
      files.push({ card, filename: row.filename })
  }
  if (!files.length || (index && index > files.length)) return unavailable()
  const matches = index ? [files[index - 1]] : files
  const shown = matches.slice(0, limit)
  const links = shown.map(({ card, filename }, i) => ({
    kind: 'board' as const,
    projectId: p,
    id: card.id,
    label:
      (matches.length > 1 ? i + 1 + '. ' : '') +
      (Array.from(scrub(filename)).slice(0, 150).join('') || tr('File')) +
      (card.personal ? ' ' + tr('· only you') : ' ' + tr('· project'))
  }))
  const multiple = matches.length > 1
  const choose = multiple && (name !== undefined || !selected.length || action === 'open')
  if (action === 'list' || choose || matches.length > limit) {
    const heading =
      matches.length > limit
        ? tr('These are the first {limit} of {count} files. Tell me a name or a number.', {
            count: matches.length,
            limit
          })
        : action === 'list'
          ? tr('Found {count} {count/file/files}.', { count: matches.length })
          : tr('There are several files. Choose a number from the list.')
    return { text: [heading, ...links.map((l) => l.label)].join('\n'), links }
  }
  if (action === 'open') {
    return {
      text: tr('Here is the file on the board. {label}', { label: links[0].label }),
      links,
      target: { tabId: 'board', blockId: links[0].id },
      reveal: true
    }
  }

  const reviewed = await selectedMaterials(
    ctx,
    a,
    p,
    shown.map((file) => file.card)
  )
  // A removal or permission change during disk I/O also invalidates the links.
  const current = await uploads(ctx, a, p)
  const excerpts = []
  const readable: string[] = []
  for (const [i, card] of reviewed.entries()) {
    const row = current.get(card.id)
    if (!row || row.revision !== card.revision || row.attachment !== card.payload.attachmentId)
      return unavailable()
    // A card's own summary/text is never evidence that we read the attachment.
    const lines = localLines(card)
    if (lines) readable.push(scrub(links[i].label + '\n' + lines))
    excerpts.push(
      links[i].label +
        '\n' +
        (lines
          ? tr('From the text\n{lines}', { lines })
          : tr("I can't preview the text. Look at the card of the file."))
    )
  }
  const answer = { text: excerpts.join('\n\n'), links }
  if (readable.length === reviewed.length && respond) return respond(answer, readable, reviewed)
  return answer
}
