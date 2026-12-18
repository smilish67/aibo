import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { sql } from 'drizzle-orm'
import type { Database, Query } from './connect.ts'

export async function migrate(db: Database, exec?: (tx: Query, text: string) => Promise<void>) {
  const dir = new URL('./migrations/', import.meta.url)
  const files = (await readdir(dir))
    .filter(
      (file) =>
        /^\d+_\w+(?:\.(sqlite|pg))?\.sql$/.test(file) &&
        !file.endsWith(db.dialect === 'pg' ? '.sqlite.sql' : '.pg.sql')
    )
    .sort()
  if (!files.length) throw new Error('No migrations found')
  const now =
    db.dialect === 'pg'
      ? 'to_char(clock_timestamp() AT TIME ZONE \'UTC\',\'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\')'
      : "strftime('%Y-%m-%dT%H:%M:%fZ','now')"
  await db.transaction(async (tx) => {
    if (tx.dialect === 'pg') await tx.rows(sql`SELECT pg_advisory_xact_lock(127621871)`)
    await tx.rows(
      sql`CREATE TABLE IF NOT EXISTS aibo_migrations(name TEXT PRIMARY KEY,digest TEXT NOT NULL)`
    )
    const applied = new Map(
      (await tx.rows<{ name: string; digest: string }>(sql`SELECT * FROM aibo_migrations`)).map((r) => [
        r.name,
        r.digest
      ])
    )
    for (const name of applied.keys())
      if (!files.includes(name)) throw new Error('Missing applied migration ' + name)
    for (const name of files) {
      const raw = await readFile(new URL(name, dir), 'utf8')
      const digest = createHash('sha256').update(raw).digest('hex')
      if (applied.get(name) === digest) continue
      if (applied.has(name)) throw new Error('Modified applied migration ' + name)
      const text = raw.replaceAll('__now__', now)
      if (exec) await exec(tx, text)
      else await tx.rows(sql.raw(text))
      await tx.rows(sql`INSERT INTO aibo_migrations (name,digest) VALUES (${name},${digest})`)
    }
  })
}
