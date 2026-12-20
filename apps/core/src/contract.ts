import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Database } from '../db/connect.ts'
import type { CanvasToAiboEvent, Role, ServerEvent, Tier, User } from '@aibo/protocol'

export type Principal = { user: User; deviceId: string }
export type Actor = Principal & { workspaceId: string; role: Role; areaId?: string }
export type Audience = { workspaceId: string; userId?: string; channelId?: string }
export type GuardInput = {
  action: string
  tier: Tier
  label: string
  projectId?: string
  payload?: Record<string, unknown>
  approvalId?: string
}
export interface Security {
  principal(req: FastifyRequest): Promise<Principal>
  /** Verify membership and, if present, project scope. Restrict guests to reads. */
  actor(req: FastifyRequest, workspaceId: string, write?: boolean, projectId?: string): Promise<Actor>
  /** Tier 2 must throw HTTP 409 {code:'approval_required', approvalId} until approved. */
  guard(actor: Actor, input: GuardInput): Promise<void>
  publish(audience: Audience, event: ServerEvent): Promise<void>
  challenge(
    actor: Actor,
    opts: {
      projectId: string
      anchorId: string
      label: string
      deviceId: string
      inject: (code: Uint8Array) => Promise<void>
    }
  ): Promise<string>
}
export interface Context {
  app: FastifyInstance
  db: Database
  security: Security
  dataRoot: string
  hooks: {
    canvas?: (actor: Actor, event: CanvasToAiboEvent) => Promise<void>
    promote?: (actor: Actor, projectId: string, blockId: string) => Promise<unknown>
    transcript?: (actor: Actor, sessionId: string, event: Record<string, unknown>) => Promise<void>
    context?: (actor: Actor) => Promise<string>
    delegate?: (actor: Actor, projectId: string, prompt: string, sourceId: string) => Promise<void>
  }
}
export type Module = (context: Context) => Promise<void>
export function fail(statusCode: number, code: string, extra: Record<string, unknown> = {}): never {
  throw Object.assign(new Error(code), { statusCode, code, extra })
}
