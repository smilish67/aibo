import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { mkdirSync } from 'node:fs'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import type { SQL } from 'drizzle-orm'
import type { SQLInputValue } from 'node:sqlite'
import { migrate } from './migrations.ts'
export { sql } from 'drizzle-orm'

export interface Query {
  readonly dialect: 'pg' | 'sqlite'
  rows<T = Record<string, unknown>>(statement: SQL): Promise<T[]>
  one<T = Record<string, unknown>>(statement: SQL): Promise<T | undefined>
}
export interface Database extends Query {
  transaction<T>(job: (tx: Query) => Promise<T>): Promise<T>
  close(): Promise<void>
}
function query(dialect: Query['dialect'], run: (statement: SQL) => Promise<unknown[]>): Query {
  return {
    dialect,
    async rows<T>(statement: SQL) {
      return (await run(statement)) as T[]
    },
    async one<T>(statement: SQL) {
      return (await run(statement))[0] as T | undefined
    }
  }
}

export async function connect(
  url = process.env.DATABASE_URL ?? 'sqlite:./data/aibo.sqlite'
): Promise<Database> {
  if (url.startsWith('sqlite:')) {
    const { DatabaseSync } = await import('node:sqlite')
    const filename = url.slice('sqlite:'.length)
    if (!filename) throw new Error('Missing sqlite filename')
    if (filename !== ':memory:') mkdirSync(dirname(resolve(filename)), { recursive: true })
    const db = new DatabaseSync(filename)
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;')
    const dialect = new SQLiteSyncDialect()
    const run = async (statement: SQL) => {
      const { sql, params } = dialect.sqlToQuery(statement)
      return db
        .prepare(sql)
        .all(...(params as SQLInputValue[]))
        .map((row) => ({ ...row }))
    }
    // Queue the entire transaction, including awaits. A concurrent request must never
    // run a statement on a connection while it belongs to another request.
    let tail = Promise.resolve()
    function exclusive<T>(job: () => Promise<T>): Promise<T> {
      const result = tail.then(job)
      tail = result.then(
        () => {},
        () => {}
      )
      return result
    }
    const tx = query('sqlite', run)
    const database: Database = {
      ...query('sqlite', (statement) => exclusive(() => run(statement))),
      transaction: (job) =>
        exclusive(async () => {
          db.exec('BEGIN IMMEDIATE')
          try {
            const value = await job(tx)
            db.exec('COMMIT')
            return value
          } catch (error) {
            db.exec('ROLLBACK')
            throw error
          }
        }),
      close: () => exclusive(async () => db.close())
    }
    try {
      await migrate(database, async (_tx, text) => db.exec(text))
    } catch (error) {
      await database.close()
      throw error
    }
    return database
  }
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('Unsupported database URL')
  const endpoint = new URL(url)
  if (process.env.PGPASSWORD_FILE && !endpoint.password)
    endpoint.password = readFileSync(process.env.PGPASSWORD_FILE, 'utf8').trim()
  const pool = new Pool({
    connectionString: endpoint.toString(),
    max: 10,
    connectionTimeoutMillis: 7000
  })
  const pg = drizzle(pool)
  const database: Database = {
    ...query('pg', async (statement) => (await pg.execute(statement)).rows),
    transaction: (job) =>
      pg.transaction((tx) => job(query('pg', async (statement) => (await tx.execute(statement)).rows))),
    close: () => pool.end()
  }
  try {
    await migrate(database)
  } catch (error) {
    await database.close()
    throw error
  }
  return database
}
