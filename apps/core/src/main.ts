import './language.ts'
import { installApps } from './apps/index.ts'
import { installArcadia } from './arcadia/index.ts'
import { connect } from '../db/connect.ts'
import { createApp } from './app.ts'
import { installSecurity } from './security/index.ts'
import { installWork } from './work/index.ts'
import { installCharacters } from './characters/index.ts'
import { installDesk } from './desk/index.ts'
import { assistant } from './assistant/index.ts'
import { installRelay } from './relay/server.ts'
import { installBrowser } from './browser/index.ts'
import { installStudio } from './characters/studio.ts'
import { inference } from './assistant/model.ts'
import { embedded } from './desktop/host.ts'
import { installDesktop, localAnswer } from './desktop/index.ts'
import { installShell } from './shell.ts'

const db = await connect()
const app = await createApp(db, [
  installSecurity,
  installDesktop,
  installWork,
  installCharacters,
  async (ctx) => {
    const reply = inference(ctx)
    await installStudio(ctx, (actor, prompt) =>
      embedded()
        ? localAnswer(ctx, actor, prompt)
        : reply(actor, { prompt, context: '', references: [], history: [], fallback: '' })
    )
  },
  installDesk,
  installApps,
  installArcadia,
  installBrowser,
  installShell,
  async (ctx) => assistant(await installRelay(ctx))(ctx)
])
const address = await app.listen({
  port: Number(process.env.PORT ?? 4310),
  host: process.env.HOST ?? '127.0.0.1'
})
console.log('Aibo Core listening on', address)
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close())
