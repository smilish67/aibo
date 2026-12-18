import { AppManifest } from '@aibo/protocol'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { sql, type Query } from '../../db/connect.ts'
import { fail } from '../contract.ts'
import { localDay } from './clock.ts'
import manifest from './manifest.json' with { type: 'json' }

// The entrypoint is a registration key only. Never import a path from a card or DB row.
export const watchdog = AppManifest.parse(manifest)

export function registered(input: unknown) {
  const manifest = AppManifest.parse(input)
  if (!isDeepStrictEqual(manifest, watchdog)) fail(422, 'unregistered_app')
  return manifest
}

const tiers = new Map<string, 0 | 1>([
  ['get_daily_spend', 0],
  ['run_cost_check', 1]
])
export const tools = new Map(
  watchdog.mcpTools.map((tool) => {
    const tier = tiers.get(tool.name)
    if (tier === undefined) throw Error('Missing registered tool policy')
    return [tool.name, { ...tool, tier }]
  })
)

const slider = watchdog.mobileSheet.widgets.find((w) => w.type === 'slider')!
export const settings = z.strictObject({
  daily_limit_usd: z.number().int().min(slider.min).max(slider.max).multipleOf(slider.step)
})
export const spend = z.strictObject({
  date: z.iso.date(),
  providers: z
    .record(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/), z.number().nonnegative().max(1e9))
    .refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 100)
})

export async function put(tx: Query, appId: string, key: string, value: unknown, now: Date) {
  await tx.rows(sql`INSERT INTO global_app_kv(app_id,key,value_json,updated_at)
 VALUES(${appId},${key},${JSON.stringify(value)},${now.toISOString()})
 ON CONFLICT(app_id,key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`)
}

export async function metrics(tx: Query, appId: string, now: Date) {
  const rows = await tx.rows<{ key: string; value_json: string }>(
    sql`SELECT key,value_json FROM global_app_kv WHERE app_id=${appId} AND key IN ('daily_limit_usd','snapshot')`
  )
  const kv = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value_json)]))
  const { daily_limit_usd } = settings.parse({ daily_limit_usd: kv.daily_limit_usd })
  const snapshot = spend.optional().parse(kv.snapshot)
  const date = localDay(now)
  const providers = snapshot?.date === date ? snapshot.providers : null
  const totalUsd = providers
    ? Number(
        Object.values(providers)
          .reduce((n, v) => n + v, 0)
          .toFixed(8)
      )
    : null
  const spend_ratio = totalUsd === null ? null : totalUsd / daily_limit_usd
  const status = spend_ratio === null ? 'no_data' : spend_ratio >= 1 ? 'over_limit' : 'ok'
  return { date, providers, totalUsd, daily_limit_usd, spend_ratio, status }
}

export async function widgets(tx: Query, appId: string, now: Date) {
  const { daily_limit_usd, spend_ratio } = await metrics(tx, appId, now)
  return { daily_limit_usd, spend_ratio }
}
