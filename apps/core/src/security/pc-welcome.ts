import { randomUUID } from 'node:crypto'
import { tr } from '@aibo/words'
import { sql } from '../../db/connect.ts'
import type { Context } from '../contract.ts'
import { digest, newWorkspace, startSession } from './identity.ts'
import { addProject } from './workspaces.ts'
import { phoneAccess } from '../desktop/phone.ts'

type Action = 'status' | 'create' | 'restore' | 'continue'
type Native = {
  run?: (action: Action) => Promise<{ state: string; token?: string }>
}

// Only the enclosed utility process installs this capability, before Core opens
// its SQLite file. No HTTP route, environment switch or renderer header grants it.
export function installPcWelcome(
  { app, db, dataRoot }: Pick<Context, 'app' | 'db' | 'dataRoot'>,
  revoke: (id: string) => void
) {
  if (db.dialect !== 'sqlite' || !app.hasDecorator('pcWelcome')) return
  const pc = app.getDecorator<Native>('pcWelcome')
  pc.run = async (action) => {
    const result = await db.transaction(async (tx) => {
      // The operator is the first account of this PC's own database. Whoever can
      // open the Windows account's files is that person, so there is no password.
      let id = (await tx.one<{ id: string }>(sql`SELECT id FROM users ORDER BY created_at,id LIMIT 1`))
        ?.id
      if (action === 'status') return { state: id ? 'returning' : 'new' }
      if (!id) {
        if (action !== 'create') return { state: 'unavailable' }
        id = randomUUID()
        // The common User contract requires a unique email. This one cannot
        // receive mail, and its password verifier matches no password.
        await tx.rows(sql`INSERT INTO users(id,email,name,password_hash)
          VALUES (${id},${id + '@pc.invalid'},${tr('Me')},${'pc-v1$auto$' + digest(randomUUID())})`)
        const { id: workspaceId } = await newWorkspace(tx, id, tr('My workspace'), 'personal-' + id)
        // The first minute is for talking to Aibo, not for naming a project. It is
        // made here, with the account, so that it can only ever be made once.
        const user = { id, email: id + '@pc.invalid', name: tr('Me') }
        await addProject(
          tx,
          dataRoot,
          { workspaceId, user, deviceId: '', role: 'owner' },
          { name: tr('My work') }
        )
      }
      // The windows of this PC start afresh. A phone stays signed in.
      const phones = new Set(phoneAccess({ app })?.sessions())
      const revoked = (
        await tx.rows<{ device_id: string }>(
          sql`SELECT device_id FROM auth_sessions WHERE user_id=${id}`
        )
      ).filter((row) => !phones.has(row.device_id))
      for (const row of revoked)
        await tx.rows(sql`DELETE FROM auth_sessions WHERE device_id=${row.device_id}`)
      const { token } = await startSession(tx, id)
      return { state: 'ready', token, revoked }
    })
    if (!result.revoked) return result
    for (const row of result.revoked) revoke(row.device_id)
    return { state: result.state, token: result.token }
  }
}
