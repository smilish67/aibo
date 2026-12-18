import { isDeepStrictEqual } from 'node:util'
import { AppManifest } from '@aibo/protocol'
import type { z } from 'zod'
import { fail } from '../contract.ts'
import { cron, due } from './clock.ts'
import type { Query } from '../../db/connect.ts'

export type Values = Record<string, unknown>
type Tool = {
  tier: 0 | 1
  run: (
    state: Readonly<Values>,
    now: Date
  ) => {
    data: Values & { status: string }
    updates?: Values
  }
}

// Built-ins receive only this app's KV snapshot, never the DB, actor or request.
export type Builtin = {
  manifest: AppManifest
  tools: Record<string, Tool>
  scheduledTool: string
  initial: Values
  measure?: (tx: Query, projectId: string, day: string) => Promise<Values>
  settings: z.ZodType<Values>
  widgets: (state: Readonly<Values>, now: Date) => Values
  spend?: (input: unknown, now: Date) => Values
}

type Entry = Omit<Builtin, 'tools'> & {
  tools: ReadonlyMap<string, Tool & { description: string }>
}

export class Registry {
  private readonly entries = new Map<string, Entry>()

  constructor(
    builtins: readonly Builtin[],
    private generated?: (manifest: AppManifest) => Builtin | undefined
  ) {
    const names = new Set<string>()
    for (const builtin of builtins) {
      const manifest = AppManifest.parse(builtin.manifest)
      if (this.entries.has(manifest.id)) throw Error('Duplicate app id')
      cron(manifest.schedule, new Date())
      const tools = new Map(
        manifest.mcpTools.map(({ name, description }) => {
          // The workspace MCP endpoint addresses tools by bare name.
          if (names.has(name)) throw Error('Duplicate MCP tool name')
          names.add(name)
          const policy = builtin.tools[name]
          if (
            !Object.hasOwn(builtin.tools, name) ||
            ![0, 1].includes(policy?.tier) ||
            typeof policy.run !== 'function'
          )
            throw Error('Missing registered tool policy')
          return [name, { ...policy, description }]
        })
      )
      if (tools.get(builtin.scheduledTool)?.tier !== 1) throw Error('Invalid scheduled tool')
      this.entries.set(manifest.id, { ...builtin, manifest, tools })
    }
  }

  // The same validated entries authorize promotion. Never expose their runtime policies or KV.
  catalog(): AppManifest[] {
    return Array.from(this.entries.values(), ({ manifest }) => structuredClone(manifest))
  }

  // Compare the original JSON, including fields that schema parsing would trim.
  // The entrypoint is data in a pinned manifest, never a module path to resolve.
  resolve(input: unknown) {
    if (!input || typeof input !== 'object' || !('id' in input) || typeof input.id !== 'string')
      fail(422, 'unregistered_app')
    const entry = this.entries.get(input.id)
    if (entry && isDeepStrictEqual(input, entry.manifest)) return entry
    if (this.generated) {
      const data = AppManifest.safeParse(input)
      const generated = data.success && this.generated(data.data)
      if (generated && isDeepStrictEqual(input, generated.manifest))
        return new Registry([generated]).resolveStatic(input.id)
    }
    fail(422, 'unregistered_app')
  }

  private resolveStatic(id: string): Entry {
    return this.entries.get(id) ?? fail(422, 'unregistered_app')
  }

  scheduled(now: Date) {
    return new Map([...this.entries].filter(([, entry]) => due(entry.manifest.schedule, now)))
  }
}
