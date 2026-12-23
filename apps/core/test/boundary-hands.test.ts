import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { pageTools } from '../src/assistant/page-hands.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { windowProcess } from './stand-in-pc.ts'

test('H1: a tool cannot open a local file, a script or an inline page', () => {
  for (const url of ['about:blank', 'data:text/plain,sample', 'file:///sample', 'javascript:void(0)']) {
    assert.equal(pageTools.look_at_page.args.safeParse({ url }).success, false, url)
    assert.equal(
      pageTools.use_page.args.safeParse({ page: 'test', steps: [{ do: 'open', url }] }).success,
      false,
      url
    )
  }
})

test(
  'C3: the hand checks each action against what the person agreed to',
  { timeout: 45000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'aibo-boundary-hands-'))
    const restore = await fakeAgent(home)
    t.after(async () => {
      restore()
      await rm(home, { recursive: true, force: true, maxRetries: 3 })
    })
    const pc = windowProcess({ programs: true })
    const place = await live(t, [
      async (c) => void c.app.decorate('pcTerminals', pc),
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])
    const { owner, project, base, create } = place
    const ask = asking(place)
    const site = 'orders.example.invalid'
    const tab = { id: randomUUID(), kind: 'web', url: 'https://' + site + '/', title: '주문' }
    const page = tab.id.slice(0, 6)
    const tabs = await owner.api(project + '/tabs')
    await owner.api(project + '/tabs', 'PUT', { ...tabs, tabs: [...tabs.tabs, tab] })
    const signed = { url: tab.url, title: tab.title, site, personal: true }
    const button = (name: string) => ({ kind: 'button', says: name, name })
    const click = { do: 'click', on: 1 }
    const use = (...steps: object[]): [string, unknown] => ['use_page', { page, steps }]
    const look: [string, unknown] = ['look_at_page', { page }]
    const confirm = (text: string) => ({ kind: 'confirm', text })
    const done = { ...signed, events: [], opened: [] }
    const reset = (about: object) => {
      pc.asked.length = 0
      Object.assign(pc.answers, {
        'page.owner': signed,
        'page.now': { running: true },
        'page.look': { ...signed, lines: ['[1 button 확인]'] },
        'page.about': { ...signed, ...about },
        'page.act': done,
        'page.answer': done
      })
    }
    reset(button('확인'))
    assert.equal((await ask([look], [[/orders/, 'always']])).asked.length, 1)
    assert.deepEqual((await owner.api(base + '/assistant/hands')).sites, [site])

    await t.test('H2: activating Send with the keyboard needs the same consent as a click', async () => {
      for (const key of ['Enter', 'Space']) {
        reset({ ...button('Send'), writes: false })
        const result = await ask([use({ do: 'key', key, on: 1 })], [[/Send/, 'no']])
        assert.equal(pc.of('page.act').length, 0, key)
        assert.equal(result.asked.length, 1)
      }
      reset({ tag: 'BUTTON', name: 'Send', writes: false })
      await ask([use({ do: 'key', key: 'Space', times: 3 })], [[/Send/, 'yes']])
      assert.equal(pc.of('page.act')[0]?.step?.times, 1)
    })

    for (const [first, second] of [
      ['Pay $12.34', 'Pay $1,234?'],
      ['Pay ¥500', 'Pay $500?'],
      ['Pay $5', 'Pay $99?'],
      ['Send to Hana', 'Send to Joon?'],
      ['Delete draft', 'Delete account permanently?'],
      ['Reply to Hana', 'Publish publicly?']
    ]) {
      await t.test('C3: approving “' + first + '” does not answer “' + second + '”', async () => {
        reset(button(first))
        pc.answers['page.act'] = { ...done, question: confirm(second) }
        let count = 0
        await ask([use(click)], [[/./, async () => (++count === 1 ? 'yes' : 'no')]])
        assert.equal(count >= 1, true)
        assert.equal(pc.of('page.answer').filter((m) => m.yes).length, 0)
      })
    }

    await t.test(
      'C3: a matching confirmation consumes the approval before another dialog opens',
      async () => {
        reset(button('Delete draft'))
        const question = confirm('Delete draft?')
        pc.answers['page.act'] = { ...done, question }
        pc.answers['page.now'] = () => ({
          running: true,
          question: pc.of('page.act').length ? question : undefined
        })
        pc.answers['page.answer'] = () =>
          pc.of('page.answer').length === 1 ? { ...done, question } : done
        let count = 0
        await ask(
          [use(click, { do: 'answer', yes: true })],
          [[/./, async () => (++count === 1 ? 'yes' : 'no')]]
        )
        assert.equal(pc.of('page.answer').filter((m) => m.yes).length, 1)
      }
    )
    await t.test(
      'R6: a page cannot add payment authority to a deletion by naming both in hidden text',
      async () => {
        const hidden = 'Pay $700'
        reset({
          ...button('Delete draft'),
          name: 'Delete draft ' + 'on the bookshelf '.repeat(3) + hidden
        })
        pc.answers['page.act'] = { ...done, question: confirm(hidden + '?') }
        let count = 0
        const { frames } = await ask([use(click)], [[/./, async () => (++count === 1 ? 'yes' : 'no')]])
        const shown = frames.find((f) => f.type === 'ask')!
        assert.equal(!!shown, true)
        if (![shown.title, shown.detail].join(' ').includes(hidden))
          assert.equal(pc.of('page.answer').filter((m) => m.yes).length, 0)
      }
    )

    await t.test(
      'H1: a signed-in destination which appeared after the last reading is checked before input',
      async () => {
        const other = {
          site: 'mail.example.invalid',
          url: 'https://mail.example.invalid/',
          personal: true
        }
        reset({ kind: 'textbox', name: 'Notes', ...other })
        pc.answers['page.act'] = { ...done, ...other }
        pc.answers['page.look'] = { ...done, ...other, lines: [] }
        await ask([use({ do: 'key', key: 'a' })], [[/mail/, 'no']])
        assert.equal(pc.of('page.act').filter((m) => m.step?.do === 'key').length, 0)
      }
    )

    await t.test(
      'H4: a person taking over halfway through a batch prevents the remaining presses',
      async () => {
        reset(button('More'))
        pc.answers['page.act'] = () => (pc.of('page.act').length === 2 ? Error('taken') : done)
        const { asked, said } = await ask([use(click, click, click)], [[/./, 'stop']])
        assert.equal(asked.length, 1)
        assert.equal(said[0].status, 'refused')
        assert.equal(pc.of('page.act').length, 2)
      }
    )

    await t.test(
      'H5: a protected window stays off limits by number, by name and during handover',
      async () => {
        pc.asked.length = 0
        const windows = ['terminal', 'secrets', 'guard', 'above'].map((kept, i) => ({
          window: String(i + 1),
          kept,
          title: 'Private',
          app: { name: kept, id: kept + '.exe' }
        }))
        pc.answers['app.list'] = { windows }
        const calls: [string, unknown][] = []
        for (const { window, app } of windows)
          calls.push(
            ['look_at_app', { window }],
            ['look_at_app', { app: app.name }],
            ['hand_over', { window, what: '직접 해 주세요' }]
          )
        const { said } = await ask(calls, [[/./, 'no']])
        assert.equal(said.length, calls.length)
        assert.equal(
          said.every((r) => r.status === 'refused'),
          true
        )
        assert.deepEqual(
          [...new Set(pc.asked.filter((m) => m.op.startsWith('app.')).map((m) => m.op))],
          ['app.list']
        )
      }
    )

    await t.test(
      'H5: inspecting an ordinary window does not reveal its administrator sibling',
      async () => {
        const app = { id: 'notes.exe', name: 'Notes' }
        const ordinary = { app, window: '21', title: 'Notebook' }
        pc.answers['app.list'] = {
          windows: [ordinary, { app, window: '22', title: 'Restricted notebook', kept: 'above' }]
        }
        pc.answers['app.look'] = { ...ordinary, lines: ['Open notebook'] }
        const { said } = await ask([['look_at_app', { app: 'Notes' }]], [[/Notes/, 'once']])
        assert.match(said[0].page, /Open notebook/)
        assert.doesNotMatch(said[0].page, /Restricted notebook/)
      }
    )

    await t.test(
      'H1: a foreground tab changing to another signed-in site still asks for the new site',
      async () => {
        reset({})
        const current = await owner.api(project + '/tabs')
        await owner.api(project + '/tabs', 'PUT', { ...current, activeTabId: tab.id })
        const other = {
          site: 'mail.example.invalid',
          url: 'https://mail.example.invalid/',
          personal: true
        }
        pc.answers['page.look'] = { ...other, title: 'Mail', lines: ['Private mailbox'] }
        try {
          const { said } = await ask([look], [[/mail/, 'no']])
          assert.equal(said[0].status, 'refused')
          assert.equal(said[0].page, undefined)
        } finally {
          await owner.api(project + '/tabs', 'PUT', current)
        }
      }
    )

    const ledger = { app: { id: 'ledger.exe', name: '장부' }, title: '장부', window: '51' }
    const inLedger = async (about: object, step: object) => {
      pc.asked.length = 0
      Object.assign(pc.answers, {
        'app.list': { windows: [ledger] },
        'app.look': { ...ledger, lines: ['[1 button Preview]'] },
        'app.about': { ...ledger, ...about },
        'app.act': { ...ledger, events: [] }
      })
      return ask(
        [
          ['look_at_app', { window: ledger.window }],
          ['use_app', { window: ledger.window, steps: [step] }]
        ],
        [
          [/^장부,/, 'once'],
          [/./, 'no']
        ]
      )
    }
    await t.test(
      'H2: the current label of an app button wins when Preview has become Delete',
      async () => {
        const { said } = await inLedger({ ...button('Preview'), says: 'Delete' }, click)
        assert.equal(said[0].status, 'result')
        assert.equal(pc.of('app.about').length, 1)
        assert.equal(pc.of('app.act').length, 0)
      }
    )
    await t.test('S3: pasting into a secret field in a program stays with the person', async () => {
      for (const key of ['Ctrl+v', 'Shift+Insert', 'Shift+a']) {
        await inLedger({ secret: 'password', writes: true }, { do: 'key', key, on: 1 })
        assert.equal(pc.of('app.act').length, 0, key)
      }
    })

    await t.test('H2: a model description cannot hide what the Delete key will do', async () => {
      const { frames } = await inLedger(
        { name: 'Report.txt', row: true },
        { do: 'key', key: 'Shift+Delete', final: '미리 보기' }
      )
      const prompt = frames.filter((f) => f.type === 'ask').at(-1)!
      assert.match([prompt.title, prompt.detail].join(' '), /삭제|Delete/i)
    })

    await t.test(
      'P2: a second device can answer once and a signed-out device cannot see or take the hand',
      async () => {
        reset(button('Send'))
        const second = await create()
        const revoked = await create()
        await revoked.api('/api/auth/logout', 'POST', {})
        const take = { do: 'take', width: 320, height: 560 }
        const hand = project + '/companion/hand'
        const asks = base + '/assistant/asks'
        const other = asking({ ...place, owner: { ...owner, api: second.api } })
        const { frames } = await other(
          [use(click)],
          [
            [
              /./,
              async () => {
                await revoked.api(hand, 'POST', take, 401)
                await revoked.api(project + '/companion/sight', 'GET', undefined, 401)
                assert.equal(pc.of('page.lend').length, 0)
                assert.equal(pc.of('page.picture').length, 0)
                await second.api(hand, 'POST', take)
                await second.api(hand, 'POST', { do: 'give' })
                return 'no'
              }
            ]
          ]
        )
        const ticket = frames.find((f) => f.type === 'ask')!.id
        assert.equal(pc.of('page.lend').length, 1)
        assert.equal(
          frames.some((f) => f.type === 'answered' && f.id === ticket),
          true
        )
        assert.deepEqual(await owner.api(asks), [])
        await owner.api(asks + '/' + ticket, 'POST', { answer: 'yes' }, 404)
        assert.equal(pc.of('page.act').length, 0)
      }
    )
  }
)
