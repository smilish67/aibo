import { Id, type BoardCard } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import { fail, type Context } from '../contract.ts'
import { access, projectKeys, projectRoot } from './access.ts'
import { board } from './board.ts'
import { documentText } from './documents.ts'

// What lies on the canvas, for a screen too small to be one: a list with a few words of each and
// where it lies, and one of them to read. Nothing is changed here.
type Kind =
  | 'page'
  | 'research'
  | 'view'
  | 'session'
  | 'web'
  | 'source'
  | 'picture'
  | 'file'
  | 'link'
  | 'issue'
  | 'thread'
const path = projectRoot + '/pages'
const text = (value: unknown) => (typeof value === 'string' ? value : '')

function kindOf({ cardType, payload: d }: BoardCard): Kind | undefined {
  if (cardType === 'anchor') return
  if (d.artifactType === 'view') return 'view'
  if (d.refType === 'window')
    return d.window === 'page' ? 'web' : d.window === 'file' ? 'source' : 'session'
  if (d.refType === 'issue' || d.refType === 'thread') return d.refType
  if (d.attachmentId) return /^image\//.test(text(d.mimeType) || text(d.summary)) ? 'picture' : 'file'
  if (d.map) return 'research'
  if (d.url && !d.documentId && !d.text) return 'link'
  return 'page'
}
/** The first words, without the marks that only mean something to a page. */
function excerpt(source: string) {
  return source
    .replace(/^#{1,6}\s.*$|^\s*\|.*$/gmu, '')
    .replace(/^\s*(?:[-*+>]|\d+\.)\s+/gmu, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/[*_`]+|^-{3,}$/gmu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 180)
}
function light(card: BoardCard, at: string) {
  const { payload: d, id, x, y, width = 300, height = 176 } = card
  const kind = kindOf(card)
  if (!kind) return []
  const file = kind === 'picture' || kind === 'file' ? text(d.attachmentId) : undefined
  const words = kind === 'view' || file ? '' : text(d.text) || text(d.summary)
  return [
    {
      id,
      kind,
      title: text(d.title) || tr('Untitled'),
      excerpt: excerpt(words),
      status: text(d.status) || undefined,
      refId: text(d.refId) || undefined,
      url: text(d.url) || undefined,
      version: typeof d.view === 'number' ? d.view : undefined,
      file: file || undefined,
      at,
      x,
      y,
      width,
      height
    }
  ]
}

export function installPages(ctx: Context) {
  const { app, db } = ctx
  const times = async (project: string) =>
    new Map(
      (
        await db.rows<{ id: string; at: string }>(
          sql`SELECT b.id,COALESCE(d.updated_at,b.updated_at) AS at FROM board_cards b
            LEFT JOIN project_documents d ON d.card_id=b.id
            WHERE b.project_id=${project} AND b.removed_at IS NULL`
        )
      ).map((row) => [row.id, String(row.at)])
    )
  app.get(path, async (req, reply) => {
    const { actor, projectId } = await access(ctx, req)
    reply.header('Cache-Control', 'private, no-store')
    const [cards, at] = await Promise.all([board(ctx, actor, projectId), times(projectId)])
    return cards
      .flatMap((c) => light(c, at.get(c.id) ?? ''))
      .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id))
  })
  app.get(path + '/:id', async (req, reply) => {
    const { actor, projectId } = await access(ctx, req)
    const { id } = projectKeys.extend({ id: Id }).parse(req.params)
    reply.header('Cache-Control', 'private, no-store')
    const [card] = await board(ctx, actor, projectId, false, [id])
    const [page] = card ? light(card, (await times(projectId)).get(id) ?? '') : []
    if (!card || !page) fail(404, 'document_not_found')
    const { documentId, map, sources, text: written, summary } = card.payload
    return {
      ...page,
      document: !!documentId,
      text: documentId ? await documentText(ctx, projectId, id) : text(written) || text(summary),
      sources: Array.isArray(sources) ? sources.filter((s) => s && typeof s === 'object') : [],
      map
    }
  })
}
