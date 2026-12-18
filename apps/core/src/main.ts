import { connect } from '../db/connect.ts'
import { createApp } from './app.ts'

const db = await connect()
const app = await createApp(db)
const address = await app.listen({
  port: Number(process.env.PORT ?? 4310),
  host: process.env.HOST ?? '127.0.0.1'
})
console.log('Aibo Core listening on', address)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close())
