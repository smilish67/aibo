import { installGoogle } from './google.ts'
import { approvals } from './approvals.ts'
import { challenges } from './challenges.ts'
import type { Module } from '../contract.ts'
import { identity } from './identity.ts'
import { hub } from './hub.ts'
import { workspaces } from './workspaces.ts'

export const installSecurity: Module = async (ctx) => {
  const auth = identity(ctx, (id) => sockets.revoke(id))
  const sockets = hub(ctx)
  const { challenge, expire } = await challenges(ctx, sockets.publish)
  const guard = approvals(ctx, sockets.publish, expire)
  ctx.security = { ...auth, publish: sockets.publish, challenge, guard }
  workspaces(ctx, sockets.disconnect)
  installGoogle(ctx)
}
