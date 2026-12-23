import { sql } from '../../db/connect.ts'
import type { Actor, Context } from '../contract.ts'
import { readProjectFile, type ProjectFile } from '../desk/files.ts'
import type { AgentFile } from '../agents/session.ts'
import { scrub } from '../secrets.ts'

/** A file that exists to hold keys. One that is only about passwords is work like any other. */
export const keyStore =
  /[\\/\x00-\x1f]|^\.?env(?!\.(?:example|sample|template)$)(?:\.|$)|\.(?:pem|p12|pfx|jks|keystore|ppk|kdbx|key)$|^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?(?:\.(?!pub$)[^.]*)?$|^\.?(?:netrc|npmrc|pypirc|pgpass|htpasswd|kubeconfig)$|^(?:credentials?|secrets?|cookies?|tokens?|api[-_]?keys?)(?:\.(?:json|ya?ml|toml|txt|ini|env|csv))?$|service[-_ ]?account.*\.json$/iu
const looked = ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].map((type) => sql`${type}`)
const wholeLimit = 16 * 1024 * 1024
export type Handed = AgentFile & {
  card: string
  /** Everybody in the project can see it. */
  shared?: boolean
}
/** Pictures and PDF files among the cards the person hands over, for a model that can look at them.
 * One that is too large, or has a name that speaks of secrets, comes without its content. */
export async function handedOver(ctx: Context, a: Actor, p: string, ids: string[]) {
  const found: (Omit<Handed, 'data'> & { data?: Buffer })[] = []
  const wanted = [...new Set(ids)].slice(0, 24)
  if (a.role !== 'owner' || !p || !wanted.length) return found
  const payload = ctx.db.dialect === 'pg' ? sql`b.payload_json::json` : sql`b.payload_json`
  const rows = await ctx.db.rows<ProjectFile & { card: string; type: string; personal: number }>(sql`
    SELECT b.id AS card,b.personal,f.id,f.filename,f.storage_path,f.size_bytes,f.mime_type AS type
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
    found.push({
      card: row.card,
      name: scrub(name).slice(0, 120),
      type: row.type,
      shared: !Number(row.personal),
      data
    })
  }
  return found
}

/** What was read for an answer is no longer what is there, or may no longer be read. */
export class StaleReview extends Error {}
