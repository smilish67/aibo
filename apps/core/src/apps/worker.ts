import { AppManifest } from '@aibo/protocol'
import { z } from 'zod'
import { fail } from '../contract.ts'
import { localDay } from './clock.ts'
import type { Builtin, Values } from './registry.ts'
import manifest from './manifest.json' with { type: 'json' }

export const watchdog = AppManifest.parse(manifest)

const slider = watchdog.mobileSheet.widgets.find((w) => w.type === 'slider')!
const settings = z.strictObject({
  daily_limit_usd: z.number().int().min(slider.min).max(slider.max).multipleOf(slider.step)
})
const spend = z.strictObject({
  date: z.iso.date(),
  providers: z
    .record(z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/), z.number().nonnegative().max(1e9))
    .refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 100)
})

function metrics(kv: Readonly<Values>, now: Date) {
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

export const costWatchdog: Builtin = {
  manifest: watchdog,
  initial: { daily_limit_usd: 50, spend_ratio: null },
  settings,
  spend(input, now) {
    const snapshot = spend.parse(input)
    if (snapshot.date !== localDay(now)) fail(400, 'wrong_day')
    return { snapshot }
  },
  widgets(kv, now) {
    const { daily_limit_usd, spend_ratio } = metrics(kv, now)
    return { daily_limit_usd, spend_ratio }
  },
  scheduledTool: 'run_cost_check',
  tools: {
    get_daily_spend: { tier: 0, run: (kv, now) => ({ data: metrics(kv, now) }) },
    run_cost_check: {
      tier: 1,
      run(kv, now) {
        const data = metrics(kv, now)
        return { data, updates: { spend_ratio: data.spend_ratio } }
      }
    }
  }
}
