import { randomBytes } from 'node:crypto'
import { Client } from 'pg'
import { connect, type Database } from '../db/connect.ts'

async function administer(server: string, statement: string) {
  const client = new Client(server)
  await client.connect()
  try {
    await client.query(statement)
  } finally {
    await client.end()
  }
}

/** An empty database for one test. It stands in memory, or on the server in TEST_DATABASE_URL. */
export async function emptyDatabase(): Promise<Database> {
  const server = process.env.TEST_DATABASE_URL
  if (!server) return connect('sqlite::memory:')
  const name = 'test_' + randomBytes(8).toString('hex')
  await administer(server, 'CREATE DATABASE ' + name)
  const url = new URL(server)
  url.pathname = '/' + name
  const db = await connect(url.href)
  return {
    ...db,
    async close() {
      await db.close()
      // The last connections take a moment to go. Forced off, they would fail the test that is over.
      for (let tries = 0; ; tries++) {
        try {
          return await administer(server, 'DROP DATABASE ' + name + (tries < 40 ? '' : ' WITH (FORCE)'))
        } catch (error) {
          if (tries >= 40) throw error
          await new Promise((resolve) => setTimeout(resolve, 50))
        }
      }
    }
  }
}
