import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

const later = (day: string, days: number) =>
  new Date(Date.parse(day) + days * 864e5).toISOString().slice(0, 10)

test(
  'Aibo reads the calendar and the Drive of the person',
  { skip: process.platform === 'win32', timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-days-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    /** What Google holds, told from the first day that is asked for. */
    let events: (from: string) => object[] = () => []
    const real = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
      const url = new URL(input)
      if (url.hostname === 'oauth2.googleapis.com')
        return Response.json({ access_token: 'a', refresh_token: 'r', expires_in: 3600 })
      if (url.hostname !== 'www.googleapis.com') return real(input, init)
      if (url.pathname === '/drive/v3/files')
        return Response.json({
          files: [{ id: 'one', name: '기획안', modifiedTime: '2026-12-22T03:00:00Z' }]
        })
      const from = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' }).format(
        Date.parse(url.searchParams.get('timeMin')!)
      )
      return Response.json({ items: events(from) })
    })
    const starting = live(t, [
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])
    // live() clears these as it starts, and the app reads them right after.
    Object.assign(process.env, {
      GOOGLE_CLIENT_ID: 'client',
      GOOGLE_CLIENT_SECRET: randomUUID(),
      GOOGLE_REDIRECT_URI: 'http://127.0.0.1:4310/api/google/callback',
      AIBO_TIMEZONE: 'Asia/Seoul'
    })
    const place = await starting
    const { owner, base, origin } = place
    const ask = asking(place)
    const access = base + '/assistant/read-access'
    async function allow(category: 'calendar' | 'file', policy: 'allow' | 'deny') {
      const { binding } = await owner.api(access)
      await owner.api(access, 'PUT', { binding, category, policy })
    }
    const read = async (when: string) => (await ask([['read_calendar', { when }]])).said[0]
    const drive = async () => (await ask([['recent_drive_files', {}]])).said[0]
    const timed = (day: string, from: string, to: string, summary: string, until = day) => ({
      id: summary,
      summary,
      start: { dateTime: `${day}T${from}:00+09:00` },
      end: { dateTime: `${until}T${to}:00+09:00` }
    })
    const whole = (day: string, end: string, summary: string) => ({
      id: summary,
      summary,
      start: { date: day },
      end: { date: end }
    })

    await t.test('says that Google is not connected, not that the day is free', async () => {
      for (const answer of [await read('today'), await drive()]) {
        assert.equal(answer.status, 'refused')
        assert.match(answer.message, /isn't connected.*Today/)
        assert.equal(answer.page, undefined)
      }
    })

    const link = async (path: string) =>
      real(origin + path, { headers: { cookie: owner.cookie }, redirect: 'manual' })
    const start = await link('/api/google/start')
    const state = new URL(start.headers.get('location')!).searchParams.get('state')
    await link('/api/google/callback?code=one&state=' + state)

    await t.test('keeps to a no of the person', async () => {
      await allow('calendar', 'deny')
      await allow('file', 'deny')
      events = (from) => [timed(from, '14:00', '15:00', '비밀 면담')]
      for (const answer of [await read('today'), await read('next'), await drive()]) {
        assert.equal(answer.status, 'refused')
        assert.equal(answer.message, 'The user did not allow this source.')
        assert.doesNotMatch(JSON.stringify(answer), /비밀|기획안/)
      }
      await allow('calendar', 'allow')
      await allow('file', 'allow')
    })

    await t.test('a day, as lines', async () => {
      events = (from) => [whole(from, later(from, 1), '휴가'), timed(from, '14:00', '15:00', '회의')]
      for (const when of ['today', 'tomorrow']) {
        const [heading, ...lines] = (await read(when)).page.split('\n')
        const day = heading.split(' ')[2]
        assert.match(heading, /^=== Calendar \d{4}-\d\d-\d\d \(Asia\/Seoul\) ===$/)
        assert.deepEqual(lines, [`${day} all day 휴가`, `${day} 14:00–15:00 회의`])
      }
      events = () => []
      assert.match((await read('today')).page, /\n\d{4}-\d\d-\d\d nothing$/)
    })

    await t.test('a week, with the days that are empty', async () => {
      events = (from) => [
        timed(later(from, 1), '14:00', '15:00', '검토'),
        whole(later(from, 2), later(from, 4), '출장'),
        timed(later(from, 4), '22:00', '02:00', '배포', later(from, 5))
      ]
      for (const when of ['this_week', 'next_week']) {
        const [heading, ...lines] = (await read(when)).page.split('\n')
        const from = heading.split(' ')[2]
        const day = (n: number) => later(from, n)
        assert.deepEqual(lines, [
          `${day(0)} nothing`,
          `${day(1)} 14:00–15:00 검토`,
          `${day(2)} all day 출장`,
          `${day(3)} all day 출장`,
          `${day(4)} 22:00–${day(5)} 02:00 배포`,
          `${day(5)} until 02:00 배포`,
          `${day(6)} nothing`
        ])
      }
    })

    await t.test('the next appointment, or that there is none', async () => {
      const soon = new Date(Date.now() + 120000).toISOString()
      events = () => [
        {
          id: 'soon',
          summary: '곧 ' + 'x'.repeat(400),
          start: { dateTime: soon },
          end: { dateTime: new Date(Date.parse(soon) + 60000).toISOString() }
        }
      ]
      const next = await read('next')
      assert.match(
        next.page,
        /^=== Next on the calendar \(Asia\/Seoul\) ===\n\d{4}-\d\d-\d\d \d\d:\d\d–/
      )
      assert.ok(next.page.length < 250)
      events = () => []
      assert.match((await read('next')).message, /Nothing new starts/)
    })

    await t.test('the latest files of the Drive', async () => {
      assert.equal(
        (await drive()).page,
        '=== Latest files in Google Drive ===\n기획안 · changed 2026-12-22'
      )
    })
  }
)
