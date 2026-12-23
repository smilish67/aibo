import type { Actor, Context } from '../contract.ts'

/** The project in a few lines, each under a name of its own, so that later only what is different
 * has to be told. */
export async function glance(_ctx: Context, _a: Actor, _p: string): Promise<Map<string, string>> {
  return new Map()
}
