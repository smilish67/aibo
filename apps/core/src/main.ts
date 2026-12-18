import { connect } from '../db/connect.ts'
import { createApp } from './app.ts'
import { installSecurity } from './security/index.ts'
import { installWork } from './work/index.ts'
import { installCharacters } from './characters/index.ts'
import { installDesk } from './desk/index.ts'
import { assistant } from './assistant/index.ts'
import { installRelay } from './relay/server.ts'

const db = await connect()
const app = await createApp(db, [
  installSecurity,
  installWork,
  installCharacters,
  installDesk,
  async (ctx) => assistant(await installRelay(ctx))(ctx)
])
const address = await app.listen({
  port: Number(process.env.PORT ?? 4310),
  host: process.env.HOST ?? '127.0.0.1'
})
console.log('Aibo Core listening on', address)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close())
