import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { installAssistant } from '../src/assistant/index.ts'
import { toolbox } from '../src/assistant/tools/index.ts'
import type { Shared } from '../src/assistant/tools/tool.ts'
import type { Role } from '../src/assistant/turn.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { windowProcess } from './stand-in-pc.ts'

type Thing = Record<string, unknown>
type Window = {
  app: { id: string; name: string }
  title: string
  lines: string[]
  things?: Record<number, Thing>
  kept?: string
}
const shot = Buffer.from('a picture of a window')
const field = (name: string, more: Thing) => ({
  name,
  says: name,
  kind: 'textbox',
  writes: true,
  ...more
})
const button = (name: string, more: Thing = {}) => ({ name, says: name, kind: 'button', ...more })
const line = (name: string) => ({ name, says: name, kind: 'row', row: true })

test(
  'Aibo uses the programs of the PC, and asks before what cannot be taken back',
  { skip: process.platform === 'win32', timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-app-hand-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const pc = windowProcess({ programs: true })
    const { owner, project, base, p, origin } = await live(t, [
      async (c) => void c.app.decorate('pcTerminals', pc),
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])

    // --- A small desktop -------------------------------------------------------------------------
    const erase = '선택한 파일을 완전히 삭제할까요?'
    const desktop: Record<string, Window> = {
      101: {
        app: { id: 'notepad.exe|Microsoft', name: '메모장' },
        title: '할 일 - 메모장',
        lines: ['[1] textbox 본문 = "우유 사기"', '[2] menuitem 파일'],
        things: {
          1: field('본문', { many: true, share: 0.9, value: '우유 사기' }),
          2: { name: '파일', says: '파일', kind: 'menuitem' },
          3: field('일기', { many: true, share: 0.9, value: '오늘은 비가 왔다. '.repeat(12) }),
          4: button('저장 안 함', { question: '변경 내용을 저장할까요?' }),
          5: button('취소', { question: '변경 내용을 저장할까요?' })
        }
      },
      202: {
        app: { id: 'kakaotalk.exe|Kakao', name: '카카오톡' },
        title: '엄마',
        lines: ['[1] textbox 메시지 입력', '[2] button 전송'],
        things: {
          1: field('메시지 입력', { many: true, share: 0.12, value: '' }),
          2: button('전송'),
          3: field('비밀번호', { secret: 'password' }),
          4: button('로그인', { signs: true })
        }
      },
      303: {
        app: { id: 'cmd.exe|Microsoft', name: '명령 프롬프트' },
        title: 'cmd',
        lines: [],
        kept: 'terminal'
      },
      404: {
        app: { id: 'explorer.exe|Microsoft', name: '파일 탐색기' },
        title: '다운로드',
        lines: ['[1] row 보고서.docx', '[2] row 설치.exe 응용 프로그램', '[3] button 삭제'],
        things: {
          1: line('보고서.docx Microsoft Word 문서'),
          2: line('설치.exe 응용 프로그램'),
          3: button('삭제'),
          4: button('예', { question: erase }),
          5: button('아니요', { question: erase }),
          6: { name: '? DeleteButton', says: '', kind: 'button', id: 'DeleteButton' },
          7: button('내보내기')
        }
      }
    }
    const installed = [
      { id: 'calc!App', name: '계산기' },
      { id: 'pass!App', name: '비밀번호 지킴이', kept: 'secrets' }
    ]
    const known = (window?: string) => desktop[window!] ?? Error('closed')
    let next: Partial<{ events: string[]; gone: boolean }> | Error = {}
    let touched: object | Error = {}
    const facts = ({ app, title }: Window) => ({ app, title })
    Object.assign(pc.answers, {
      'app.list': () => ({
        windows: Object.entries(desktop).map(([window, { app, title, kept }]) => ({
          window,
          app,
          title,
          kept
        }))
      }),
      'app.find': ({ name }: { name: string }) => installed.filter((one) => one.name.includes(name)),
      'app.open': () => {
        desktop[505] = { app: { id: 'calc', name: '계산기' }, title: '계산기', lines: ['[1] button 9'] }
        return { window: '505', ...facts(desktop[505]) }
      },
      'app.look': ({ window, whole }: { window: string; whole: boolean }) => {
        const one = known(window)
        if (one instanceof Error) return one
        return { ...facts(one), ...(whole ? { lines: one.lines } : { changed: ['바뀐 곳: 끝줄'] }) }
      },
      'app.about': ({ window, step }: { window: string; step: { on?: number } }) => ({
        ...facts(desktop[window]),
        ...desktop[window].things?.[step.on ?? 0]
      }),
      'app.act': ({ window, step }: { window: string; step: Record<string, string> }) => {
        const now = next
        next = {}
        const one = desktop[window].things?.[Number(step.on)]
        if (one && step.do === 'type') one.value = (step.add ? one.value : '') + step.text
        return now instanceof Error ? now : { events: [], ...facts(desktop[window]), ...now }
      },
      'app.picture': () => ({ data: shot.toString('base64'), at: { x: 250, y: 500 } }),
      'app.touch': () => touched
    })
    const ask = asking({ origin, project, owner, base, p })
    const forget = () => (pc.asked.length = 0)
    const may = (name: string) => new RegExp('^' + name + ', 제가 대신 써도 될까요')
    const look = (window: string): [string, unknown] => ['look_at_app', { window }]
    const use = (window: string, ...steps: Thing[]): [string, unknown] => ['use_app', { window, steps }]
    const acts = () => pc.of('app.act').map((m) => [m.step?.do, m.step?.on])
    const settings = base + '/assistant/hands'

    await t.test('it knows what is open, and no more of it than the names', async () => {
      const { said, asked } = await ask([['look_at_app', {}]])
      assert.deepEqual(asked, [])
      assert.match(said[0].page, /^window 101 · 메모장$/m)
      assert.match(said[0].page, /^window 303 · 명령 프롬프트 · not for you$/m)
      assert.doesNotMatch(said[0].page, /할 일|엄마|다운로드/)
    })

    // The stand-in asks before it uses anything, as the agent does until its user tells it otherwise.
    await t.test('what the app lends to its agent needs no word, what others lend it does', async () => {
      assert.deepEqual((await ask([['look_at_app', {}]])).asked, [])
      const { asked, frames, text } = await ask(
        [
          ['permit', { ServerName: 'mail', ToolName: 'send', Arguments: {} }],
          ['permit', { ServerName: 'aibo', ToolName: 'something_else', Arguments: {} }]
        ],
        [
          [/^mail 도구 쓰기/, 'yes'],
          [/^aibo 도구 쓰기/, 'no']
        ]
      )
      assert.equal(asked.length, 2)
      assert.equal(frames.find((f) => f.type === 'ask')!.detail, 'send')
      assert.match(text, /allow[^]*deny/)
    })
    await t.test('each program needs the word of the person once', async () => {
      forget()
      const no = await ask([look('101')], [[may('메모장'), 'no']])
      assert.equal(no.said[0].status, 'refused')
      assert.equal(pc.of('app.look').length, 0)
      const once = await ask([look('101'), look('101')], [[may('메모장'), 'once']])
      assert.equal(once.asked.length, 1)
      assert.match(once.said[1].page, /^window 101 · 메모장 · "할 일 - 메모장"\n\[1\] textbox 본문/)
      assert.deepEqual(
        once.frames.filter((f) => f.type === 'hand').map((f) => [f.on, f.title, f.tabId]),
        [
          [true, '메모장', undefined],
          [false, undefined, undefined]
        ]
      )
      assert.ok(pc.of('app.free').length)
      assert.equal((await ask([look('101')], [[may('메모장'), 'always']])).asked.length, 1)
      assert.deepEqual((await ask([look('101')])).asked, [])
      const app = { id: 'notepad.exe|Microsoft', name: '메모장' }
      assert.deepEqual(await owner.api(settings), { sites: [], apps: [app] })
      assert.match((await ask([['look_at_app', {}]])).said[0].page, /메모장 · "할 일 - 메모장"/)
      assert.deepEqual(await owner.api(settings, 'DELETE', { app: app.id }), { sites: [], apps: [] })
      assert.equal((await ask([look('101')], [[may('메모장'), 'always']])).asked.length, 1)
    })

    await t.test('it finds a program by its name, and opens one that is not open', async () => {
      const open = await ask([['look_at_app', { app: '메모장' }]])
      assert.match(open.said[0].page, /^window 101/)
      const none = await ask([['look_at_app', { app: '포토샵' }]])
      assert.match(none.said[0].message, /No program has this name\. Open now: 메모장, 카카오톡/)
      const { said, asked, steps } = await ask(
        [['look_at_app', { app: '계산기' }]],
        [[may('계산기'), 'once']]
      )
      assert.equal(asked.length, 1)
      assert.match(said[0].page, /^window 505 · 계산기/)
      assert.deepEqual(steps, ['계산기 열기', '계산기 보기'])
      delete desktop[505]
    })

    await t.test('it also finds a program by what stands at the top of its window', async () => {
      const { said, asked, frames } = await ask(
        [
          ['look_at_app', { app: '할 일' }],
          ['look_at_app', { app: '다운로드' }]
        ],
        [[may('파일 탐색기'), 'once']]
      )
      assert.match(said[0].page, /^window 101 · 메모장/)
      assert.match(said[1].page, /^window 404 · 파일 탐색기/)
      // The person knows it by that, so the question says it too.
      assert.equal(asked.length, 1)
      assert.match(frames.find((f) => f.type === 'ask')!.detail!, /^‘다운로드’ 창이에요\. 보내기나 삭제/)
      desktop[102] = { ...desktop[101], title: '장보기 - 메모장' }
      const two = await ask([['look_at_app', { app: '메모장' }]])
      assert.match(
        two.said[0].page,
        /^window 101 .*\nalso open: window 102 · 메모장 · "장보기 - 메모장"\n\[1\]/
      )
      const second = await ask([['look_at_app', { app: '장보기' }]])
      assert.match(second.said[0].page, /^window 102 .*\nalso open: window 101/)
      desktop[102] = { ...desktop[202], app: { id: 'other.exe|', name: '다른 메신저' } }
      const many = await ask([['look_at_app', { app: '엄마' }]])
      assert.match(many.said[0].message, /Several windows say so\. .*: 다른 메신저, 카카오톡/)
      delete desktop[102]
      const kept = await ask([['look_at_app', { app: 'cmd' }]])
      assert.match(kept.said[0].message, /Run commands with your own tools/)
    })

    await t.test('some programs are only for the person', async () => {
      forget()
      const { said, asked } = await ask([look('303'), ['look_at_app', { app: '비밀번호 지킴이' }]])
      assert.deepEqual(asked, [])
      assert.match(said[0].message, /Run commands with your own tools/)
      assert.match(said[1].message, /keeps passwords/)
      assert.equal(pc.of('app.look').length + pc.of('app.open').length, 0)
    })

    await t.test('it writes and says what it did, and takes nothing away unasked', async () => {
      forget()
      const { said, asked, steps } = await ask([
        look('101'),
        use('101', { do: 'type', on: 1, text: '\n빵 사기', add: true }, { do: 'click', on: 2 })
      ])
      assert.deepEqual(asked, [])
      assert.match(said[1].message, /^1\. ok\n2\. ok$/)
      assert.match(said[1].page, /What changed in the window:\n바뀐 곳: 끝줄/)
      assert.deepEqual(steps.slice(1), ['메모장 · ‘본문’에 “빵 사기” 쓰기', '메모장 · ‘파일’ 누르기'])
      // Something long that the person wrote would be gone.
      const over = await ask(
        [look('101'), use('101', { do: 'type', on: 3, text: '맑음' })],
        [[/^‘일기’에 있던 글 바꾸기$/, 'no']]
      )
      assert.match(over.said[1].message, /does not want this step/)
      const lost = await ask(
        [look('101'), use('101', { do: 'click', on: 4 })],
        [[/^‘저장 안 함’ 누르기$/, 'no']]
      )
      assert.equal(lost.said[1].status, 'refused')
      assert.deepEqual((await ask([look('101'), use('101', { do: 'click', on: 5 })])).asked, [])
    })

    await t.test('what it wrote itself it may write anew', async () => {
      const long = '초안입니다. '.repeat(20)
      const things = desktop[101].things!
      things[6] = field('초안', { many: true, share: 0.9, value: '' })
      const { asked, said } = await ask([
        look('101'),
        use('101', { do: 'type', on: 6, text: long }),
        ['quiet', ['look_at_app', { window: '101' }]],
        use('101', { do: 'type', on: 6, text: '다시 쓴 글' })
      ])
      assert.deepEqual(asked, [])
      assert.equal(said.at(-1).status, 'result')
      assert.equal(things[6].value, '다시 쓴 글')
      // Once the person has gone on writing there it is theirs.
      things[6].value = long
      const theirs = await ask(
        [look('101'), use('101', { do: 'type', on: 6, text: '또 다른 글' })],
        [[/^‘초안’에 있던 글 바꾸기$/, 'no']]
      )
      assert.equal(theirs.said[1].status, 'refused')
    })

    await t.test('sending something to somebody is asked about', async () => {
      const text = '오늘 저녁 7시에 갈게요'
      const type = { do: 'type', on: 1, text, enter: true }
      const no = await ask(
        [look('202'), use('202', type)],
        [
          [may('카카오톡'), 'always'],
          [/^‘메시지 입력’에 쓴 글 보내기$/, 'no']
        ]
      )
      assert.equal(no.said[1].status, 'refused')
      const card = no.frames.filter((f) => f.type === 'ask').at(-1)!
      assert.equal(card.detail, text + ' · 카카오톡 · 엄마')
      const yes = await ask(
        [look('202'), use('202', { do: 'type', on: 1, text }, { do: 'click', on: 2 })],
        [[/^‘전송’ 누르기$/, 'yes']]
      )
      assert.equal(yes.asked.length, 1)
      assert.match(yes.said[1].message, /^1\. ok\n2\. ok$/)
    })

    await t.test('the program may ask about what was just allowed, but only about that', async () => {
      forget()
      const answers: [RegExp, string][] = [
        [may('파일 탐색기'), 'always'],
        [/^‘삭제’ 누르기$/, 'yes']
      ]
      const { asked, said } = await ask(
        [look('404'), use('404', { do: 'click', on: 3 }), use('404', { do: 'click', on: 4 })],
        answers
      )
      assert.equal(asked.length, 2)
      assert.deepEqual([said[1].status, said[2].status], ['result', 'result'])
      // A question that comes by itself, or a second one, needs its own word.
      const title = /^“선택한 파일을 완전히 삭제할까요\?”에 ‘예’ 누르기$/
      const alone = await ask([look('404'), use('404', { do: 'click', on: 4 })], [[title, 'no']])
      assert.equal(alone.said[1].status, 'refused')
      const second = await ask(
        [
          look('404'),
          use('404', { do: 'click', on: 3 }, { do: 'click', on: 4 }, { do: 'click', on: 4 })
        ],
        [...answers, [title, 'no']]
      )
      assert.equal(second.asked.length, 2)
      assert.deepEqual((await ask([look('404'), use('404', { do: 'click', on: 5 })])).asked, [])
      // Nor does a thing without words get past.
      const mute = await ask([look('404'), use('404', { do: 'click', on: 6 })], [[/누르기$/, 'no']])
      assert.equal(mute.said[1].status, 'refused')
      assert.deepEqual((await ask([look('404'), use('404', { do: 'click', on: 7 })])).asked, [])
    })

    await t.test('opening a document is one thing, starting a program another', async () => {
      assert.deepEqual((await ask([look('404'), use('404', { do: 'double', on: 1 })])).asked, [])
      const start = await ask(
        [look('404'), use('404', { do: 'double', on: 2 })],
        [[/^‘설치\.exe 응용 프로그램’ 실행하기$/, 'no']]
      )
      assert.equal(start.said[1].status, 'refused')
      const erase = await ask(
        [look('404'), use('404', { do: 'key', on: 1, key: 'Delete' })],
        [[/지우기$/, 'no']]
      )
      assert.equal(erase.said[1].status, 'refused')
    })

    await t.test('secrets and signing in stay with the person', async () => {
      forget()
      const { said } = await ask([
        look('202'),
        use('202', { do: 'type', on: 3, text: 'hunter2' }),
        use('202', { do: 'click', on: 4 })
      ])
      assert.deepEqual(
        said.slice(1).map((s) => [s.status, /hand_over/.test(s.message)]),
        [
          ['refused', true],
          ['refused', true]
        ]
      )
      assert.deepEqual(acts(), [])
      const over = await ask(
        [look('202'), ['hand_over', { window: '202', what: '카카오톡에 로그인해 주세요.' }]],
        [[/^카카오톡에 로그인해 주세요\.$/, 'done']]
      )
      assert.deepEqual(
        pc.of('app.leave').map((m) => m.person),
        [true, false]
      )
      assert.match(over.said[1].page, /메시지 입력/)
      // It knows the window from before. The person need not wait for another look.
      const at = await ask(
        [['hand_over', { window: '202', what: '카카오톡에 로그인해 주세요.' }]],
        [[/^카카오톡에 로그인해 주세요\.$/, 'done']]
      )
      assert.match(at.said[0].page, /메시지 입력/)
    })

    await t.test('it waits while the person is in the window, and goes when it is closed', async () => {
      next = Error('taken')
      const wait = await ask(
        [look('101'), use('101', { do: 'click', on: 2 }, { do: 'click', on: 2 })],
        [[/^직접 하시는 동안 기다릴게요$/, 'go on']]
      )
      assert.match(wait.said[1].message, /did something on the window themself and now says: go on/)
      assert.equal(pc.of('app.leave').at(-1)?.person, false)
      next = Error('closed')
      const gone = await ask([look('101'), use('101', { do: 'click', on: 2 })])
      assert.match(gone.said[1].message, /The user closed this window/)
      next = { events: ['The window is closed now.'], gone: true }
      const done = await ask([look('101'), use('101', { do: 'close' })])
      assert.equal(done.said[1].status, 'result')
      assert.equal(done.said[1].page, undefined)
      next = Error('busy')
      const busy = await ask([look('101'), use('101', { do: 'key', key: 'F5' })])
      assert.match(busy.said[1].message, /the user is using them right now/)
    })

    await t.test('what it has in hand can be watched and used from elsewhere', async () => {
      const see = () =>
        fetch(origin + project + '/companion/sight?width=600', { headers: { cookie: owner.cookie } })
      assert.equal((await see()).status, 204)
      let seen: Response | undefined
      let field: unknown
      next = Error('taken')
      touched = { field: { kind: 'text', label: '본문', value: '우유 사기' } }
      await ask(
        [look('101'), use('101', { do: 'click', on: 2 })],
        [
          [
            /^직접 하시는 동안/,
            async () => {
              seen = await see()
              await owner.api(project + '/companion/hand', 'POST', { do: 'show' })
              field = await owner.api(project + '/companion/hand', 'POST', { do: 'tap', x: 500, y: 400 })
              return '여기까지'
            }
          ]
        ]
      )
      assert.equal(Buffer.from(await seen!.arrayBuffer()).toString(), shot.toString())
      assert.equal(seen!.headers.get('x-aibo-hand'), '250,500')
      assert.deepEqual(field, touched)
      assert.equal(pc.of('app.show').at(-1)?.window, '101')
    })

    await t.test(
      'it is only offered where there are programs, to whoever works and not to who talks',
      () => {
        const hands = ['look_at_app', 'use_app', 'look_at_page', 'hand_over']
        const offered = (programs: boolean, role: Role) => {
          const place = { pc: true, own: true, pages: true, programs, google: false }
          const { list } = toolbox({ ctx: {} } as Shared, new Map(), place)
          const names = list({}, role).map(({ name }) => name)
          return hands.filter((name) => names.includes(name))
        }
        assert.deepEqual(offered(true, 'make'), hands)
        assert.deepEqual(offered(true, 'alone'), hands)
        assert.deepEqual(offered(false, 'make'), hands.slice(2))
        assert.deepEqual(offered(true, 'talk'), [])
      }
    )
  }
)
