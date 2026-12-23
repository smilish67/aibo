import { CronExpressionParser } from 'cron-parser'
import type { FastifyInstance } from 'fastify'

/** Where the person is: on their PC what the PC says, on a server what is set there. */
export const timeZone = () =>
  process.env.AIBO_TIMEZONE || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

export function localDay(now: Date) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timeZone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(now)
}

/** The wall clock of the person, as 09:05. */
export const localTime = (now: Date) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: timeZone(),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).format(now)

export function cron(schedule: string, now: Date) {
  return CronExpressionParser.parse(schedule, { currentDate: now, tz: timeZone() })
}

export function due(schedule: string, now: Date) {
  const minute = new Date(now)
  minute.setUTCSeconds(0, 0)
  return cron(schedule, minute).includesDate(minute)
}

// Evaluate the startup minute too. Durable DB claims deduplicate across restarts and replicas.
export function everyMinute(app: FastifyInstance, name: string, run: (now: Date) => Promise<unknown>) {
  localDay(new Date()) // reject invalid time zones before starting
  let timer: NodeJS.Timeout | undefined
  let pending: Promise<void> | undefined
  let stopped = false
  async function tick() {
    try {
      await run(new Date())
    } catch {
      app.log.error({ worker: name }, 'Scheduled job failed')
    } finally {
      if (!stopped) timer = setTimeout(start, 60000 - (Date.now() % 60000)).unref()
    }
  }
  function start() {
    pending = tick()
  }
  app.addHook('onReady', async () => {
    start()
    await pending
  })
  app.addHook('preClose', async () => {
    stopped = true
    clearTimeout(timer)
    await pending
  })
}
