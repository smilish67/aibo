import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TabSpace } from '@aibo/protocol'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { sql } from '../db/connect.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { windowProcess } from './stand-in-pc.ts'

/** A page of the stand-in browser. */
type Page = {
  url: string
  title: string
  lines: string[]
  things?: Record<number, object>
}
const shot = Buffer.from('a picture of a page')

test(
  'Aibo uses web pages, and asks before what cannot be taken back',
  { skip: process.platform === 'win32', timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-page-hand-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const pc = windowProcess()
    const { owner, project, base, p, w, db, origin, create } = await live(t, [
      async (c) => void c.app.decorate('pcTerminals', pc),
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])

    // --- A small web -----------------------------------------------------------------------------
    /** Sites that know the person. */
    const signedIn = new Set(['shop.example', 'mail.example'])
    const web: Record<string, Page> = {
      'https://news.example/': { url: '', title: '소식', lines: ['# 소식', '[1] link 첫 기사'] },
      'https://shop.example/cart': {
        url: '',
        title: '장바구니',
        lines: ['# 장바구니', '- 노트북 1,290,000원', '[1] button 결제하기', '[2] button 수량 늘리기'],
        things: {
          1: { name: '결제하기', says: '결제하기', kind: 'button' },
          2: { name: '수량 늘리기', says: '+', kind: 'button' },
          3: { name: '비밀번호', kind: 'textbox', type: 'password', secret: 'password' },
          4: { name: '로그인', says: '로그인', submits: true, form: { sends: true, password: true } },
          5: { name: '주문 내역', says: '주문 내역', kind: 'link', link: 'https://shop.example/orders' },
          6: { name: '비우기', says: '비우기', kind: 'button' },
          7: { name: '첨부', says: '파일 첨부', kind: 'button' },
          8: { name: '비우기', says: '비우기', kind: 'button', question: '장바구니를 비울까요?' },
          9: { name: '구독하기', says: '구독하기', kind: 'button', question: '무료 배송을 구독할까요?' }
        }
      },
      'https://mail.example/': {
        url: '',
        title: '받은편지함',
        lines: ['# 받은편지함', '[1] textbox 답장 쓰기'],
        things: { 1: { name: '답장 쓰기', kind: 'textbox', many: true, rich: true } }
      },
      'https://forum.example/': {
        url: '',
        title: '게시판',
        lines: ['[1] textbox 검색'],
        things: { 1: { name: '검색', kind: 'textbox', form: { sends: false, search: true } } }
      },
      'http://localhost:5173/': {
        url: '',
        title: '내가 만드는 앱',
        lines: ['[1] button 삭제', '[2] textbox 비밀번호'],
        things: {
          1: { name: '삭제', says: '삭제', kind: 'button' },
          2: { name: '비밀번호', kind: 'textbox', type: 'password', secret: 'password' }
        }
      }
    }
    for (const [url, page] of Object.entries(web)) page.url = url
    const owns = (url: string) => {
      const { hostname } = new URL(url)
      return { site: hostname, personal: signedIn.has(hostname), known: signedIn.has(hostname) }
    }
    const pages = new Map<string, Page>()
    const at = (key?: string) => pages.get(key!)!
    /** What the next step brings about. */
    let next: { events?: string[]; opened?: string[]; question?: object; to?: string } | Error = {}
    const state = (page: Page) => ({ url: page.url, title: page.title, ...owns(page.url) })
    function acted(key?: string) {
      const now = next
      next = {}
      if (now instanceof Error) return now
      if (now.to) pages.set(key!, web[now.to])
      const { events = [], opened = [], question } = now
      return { events, opened, question, ...state(at(key)) }
    }
    Object.assign(pc.answers, {
      'page.owner': ({ url }: { url: string }) => owns(url),
      'page.now': ({ key }: { key: string }) => ({ running: pages.has(key), question: waits }),
      'page.look': ({ key, url, whole }: { key: string; url?: string; whole: boolean }) => {
        if (!pages.has(key)) {
          if (!url || !web[url]) return { ...state({ url: url!, title: '', lines: [] }), error: 'load' }
          pages.set(key, web[url])
        }
        const { lines } = at(key)
        return { ...state(at(key)), ...(whole ? { lines } : { changed: ['바뀐 곳: 끝줄'] }) }
      },
      'page.about': ({ key, step }: { key: string; step: { on?: number } }) => ({
        ...at(key).things?.[step.on ?? 0],
        ...state(at(key))
      }),
      'page.act': ({ key, step }: { key: string; step: { do: string; url?: string } }) => {
        if (step.do === 'open') next = { to: step.url }
        return acted(key)
      },
      'page.answer': ({ key }: { key: string }) => {
        waits = undefined
        return acted(key)
      },
      'page.picture': () => ({ data: shot.toString('base64'), at: { x: 250, y: 500 } }),
      'page.touch': () => touched
    })
    /** What a touch from the phone comes back with. */
    let touched: object | Error = {}
    let waits: object | undefined

    const ask = asking({ origin, project, owner, base, p })
    const tabs = () => owner.api(project + '/tabs') as Promise<TabSpace>
    const tabOf = async (url: string) => (await tabs()).tabs.find((tab) => tab.url === url)!
    const look = (url: string): [string, unknown] => ['look_at_page', { url }]
    const forget = () => (pc.asked.length = 0)
    const may = (site: string) => new RegExp('^' + site.replace('.', '\\.') + ', 제가 대신 써도 될까요')

    await t.test('a page it only reads comes and goes beside what the person looks at', async () => {
      const before = await tabs()
      const { said, frames, asked } = await ask([look('https://news.example/')])
      assert.deepEqual(asked, [])
      assert.equal(said[0].status, 'result')
      const id = frames.find((f) => f.type === 'tab')!.tabId!
      assert.match(said[0].page, new RegExp('^page ' + id.slice(0, 6) + ' · "소식"'))
      assert.match(said[0].page, /\[1\] link 첫 기사/)
      const quiet = frames.filter((f) => f.type === 'tab')
      assert.ok(quiet.every((f) => f.quiet && f.tabId === id))
      assert.deepEqual([quiet[1].title, quiet.at(-1)?.closed], ['소식', true])
      assert.deepEqual(
        frames.filter((f) => f.type === 'hand').map((f) => [f.on, f.tabId]),
        [
          [true, id],
          [false, undefined]
        ]
      )
      assert.deepEqual(pc.of('page.drop').at(-1)?.keys, [p + '/' + id])
      assert.deepEqual(await tabs(), before)
    })
    await t.test('an address the person names is read like any other thing of theirs', async () => {
      const before = await tabs()
      const { said, asked } = await ask([
        ['read', { things: ['https://news.example/', 'http://localhost:5173/'] }],
        ['read', { things: ['https://gone.example/'] }]
      ])
      assert.deepEqual(asked, [])
      assert.match(said[0].page, /=== https:\/\/news\.example\/ ===[^]*첫 기사[^]*button 삭제/)
      assert.deepEqual(
        [said[1].status, said[1].page?.match(/did not load/)?.[0]],
        ['refused', 'did not load']
      )
      assert.deepEqual(await tabs(), before)
      // The site knows them, so they are asked, as with any other hand on it.
      const shop = ['read', { things: ['https://shop.example/cart'] }] as [string, unknown]
      const no = await ask([shop], [[may('shop.example'), 'no']])
      assert.match(no.said[0].page, /does not want you to act on shop\.example/)
    })
    /** Opens a page for good, as the person does. */
    async function visit(url: string) {
      const space = await tabs()
      const id = randomUUID()
      const all = [...space.tabs, { id, kind: 'web', url, title: web[url].title }]
      await owner.api(project + '/tabs', 'PUT', { ...space, tabs: all })
      return id.slice(0, 6)
    }

    await t.test('a page the person keeps is known, and stays', async () => {
      const page = await visit('https://news.example/')
      const { text } = await ask([['echo', 'web_tabs']])
      assert.match(text, new RegExp(page + ' · 소식 · news.example'))
      await ask([['look_at_page', { page }]])
      assert.ok(await tabOf('https://news.example/'))
      // One that was taken out onto the canvas counts as well.
      await owner.api(project + '/windows', 'POST', {
        window: 'page',
        refId: 'canvas-page',
        url: 'https://forum.example/',
        title: '게시판'
      })
      const again = await ask([['echo', 'web_tabs']])
      assert.match(again.text, /canvas · 게시판 · forum\.example · on the canvas/)
      const board = await ask([['look_at_page', { page: 'canvas' }]])
      assert.match(board.said[0].page, /textbox 검색/)
    })

    await t.test('where the person is signed in, it needs their word once', async () => {
      forget()
      const site = may('shop.example')
      const no = await ask([look('https://shop.example/cart')], [[site, 'no']])
      assert.equal(no.said[0].status, 'refused')
      assert.equal(pc.of('page.look').length, 0)
      assert.equal(await tabOf('https://shop.example/cart'), undefined)
      const twice = [look('https://shop.example/cart'), look('https://shop.example/cart')]
      const once = await ask(twice, [[site, 'once']])
      assert.equal(once.asked.length, 1)
      assert.match(once.said[1].page, /노트북/)
      assert.equal((await ask(twice, [[site, 'always']])).asked.length, 1)
      assert.deepEqual((await ask(twice)).asked, [])
      const settings = base + '/assistant/hands'
      assert.deepEqual(await owner.api(settings), { sites: ['shop.example'], apps: [] })
      const without = await owner.api(settings, 'DELETE', { site: 'shop.example' })
      assert.deepEqual(without, { sites: [], apps: [] })
      assert.equal((await ask(twice, [[site, 'always']])).asked.length, 1)
    })

    await ask([['look_at_page', { page: await visit('https://shop.example/cart') }]])
    const cart = async () => (await tabOf('https://shop.example/cart')).id.slice(0, 6)
    await t.test('small steps go on, and what cannot be taken back is asked about', async () => {
      const page = await cart()
      forget()
      const small = await ask([['use_page', { page, steps: [{ do: 'click', on: 2 }] }]])
      assert.deepEqual(small.asked, [])
      assert.match(small.said[0].message, /^1\. ok/)
      assert.match(small.said[0].page, /What changed on the page:\n바뀐 곳: 끝줄/)
      assert.ok(small.steps.includes('shop.example · ‘수량 늘리기’ 누르기'))

      const pay = { do: 'click', on: 1, final: '노트북 1,290,000원에 주문하기' }
      const title = /^노트북 1,290,000원에 주문하기$/
      const no = await ask(
        [['use_page', { page, steps: [pay, { do: 'click', on: 2 }] }]],
        [[title, 'no']]
      )
      assert.equal(no.said[0].status, 'refused')
      assert.match(no.said[0].message, /does not want this step.*\nThe other 1 steps were not done/s)
      assert.deepEqual(
        pc.of('page.act').map((m) => m.step?.on),
        [2]
      )
      const yes = await ask([['use_page', { page, steps: [pay] }]], [[title, 'yes']])
      assert.equal(yes.said[0].status, 'result')
      const card = yes.frames.find((f) => f.type === 'ask')!
      assert.equal(card.detail, '‘결제하기’ 누르기 · shop.example')
      // The hand stands on the button while the person decides.
      const order = pc.asked.map((m) => m.op)
      assert.ok(order.lastIndexOf('page.point') < order.lastIndexOf('page.act'))
    })

    await t.test('also when Aibo does not say so itself', async () => {
      const page = await cart()
      const hidden = await ask(
        [['use_page', { page, steps: [{ do: 'click', on: 1 }] }]],
        [[/^‘결제하기’ 누르기$/, 'no']]
      )
      assert.equal(hidden.said[0].status, 'refused')
      // Looking at past orders is no order.
      const orders = await ask([['use_page', { page, steps: [{ do: 'click', on: 5 }] }]])
      assert.deepEqual(orders.asked, [])
      // What the page asks about a step the person has just allowed needs no second word.
      next = { question: { kind: 'confirm', text: '정말 비울까요?' } }
      const empty = await ask(
        [['use_page', { page, steps: [{ do: 'click', on: 6 }] }]],
        [[/^‘비우기’ 누르기$/, 'yes']]
      )
      assert.equal(empty.asked.length, 1)
      assert.equal(pc.of('page.answer').at(-1)?.yes, true)
      // Nor does a small window the page draws for it itself, once. Another matter does.
      const step = (on: number) => ({ do: 'click', on })
      const twice = await ask(
        [
          ['use_page', { page, steps: [step(6)] }],
          ['use_page', { page, steps: [step(8)] }],
          ['use_page', { page, steps: [step(8)] }]
        ],
        [
          [/^‘비우기’ 누르기$/, 'yes'],
          [/^“장바구니를 비울까요\?”에 ‘비우기’ 누르기$/, 'yes']
        ]
      )
      assert.equal(twice.asked.length, 2)
      const other = await ask(
        [['use_page', { page, steps: [step(6), step(9)] }]],
        [
          [/^‘비우기’ 누르기$/, 'yes'],
          [/^“무료 배송을 구독할까요\?”에 ‘구독하기’ 누르기$/, 'no']
        ]
      )
      assert.equal(other.said[0].status, 'refused')
      next = { question: { kind: 'confirm', text: '이제 유료 회원을 구독할까요?' } }
      const sly = await ask([['use_page', { page, steps: [step(6)] }]], [[/^‘비우기’ 누르기$/, 'yes']])
      assert.match(sly.said[0].message, /The page asks: "이제 유료 회원을 구독할까요\?"/)
      // A question that came by itself does.
      waits = { kind: 'confirm', text: '계정을 닫을까요?' }
      const closing = await ask(
        [['use_page', { page, steps: [{ do: 'answer', yes: true }] }]],
        [[/^“계정을 닫을까요\?”에 확인 누르기$/, 'no']]
      )
      assert.equal(closing.said[0].status, 'refused')
      assert.equal(pc.of('page.answer').at(-1)?.yes, false)
    })

    await t.test('secrets and signing in stay with the person', async () => {
      const page = await cart()
      forget()
      const secret = await ask([
        ['use_page', { page, steps: [{ do: 'type', on: 3, text: 'hunter2' }] }],
        ['use_page', { page, steps: [{ do: 'click', on: 4 }] }]
      ])
      assert.deepEqual(
        secret.said.map((s) => [s.status, /hand_over/.test(s.message)]),
        [
          ['refused', true],
          ['refused', true]
        ]
      )
      assert.equal(pc.of('page.act').length, 0)
      const over = await ask(
        [['hand_over', { page, what: '쇼핑몰에 로그인해 주세요.' }]],
        [[/^쇼핑몰에 로그인해 주세요\.$/, 'done']]
      )
      assert.deepEqual(
        pc.of('page.leave').map((m) => m.person),
        [true, false]
      )
      assert.ok(over.frames.some((f) => f.type === 'tab' && !f.quiet))
      assert.match(over.said[0].page, /노트북/)
    })

    await t.test('a file goes only where the person says', async () => {
      const page = await cart()
      const file = join(root, '견적서.pdf')
      await writeFile(file, 'paper')
      forget()
      const steps = (path: string) => [{ do: 'attach', on: 7, file: path }]
      const missing = await ask([['use_page', { page, steps: steps(file + '.none') }]])
      assert.match(missing.said[0].message, /no such file/)
      const sent = await ask(
        [['use_page', { page, steps: steps(file) }]],
        [[/^견적서\.pdf 올리기$/, 'yes']]
      )
      assert.equal(sent.said[0].status, 'result')
      assert.deepEqual(pc.of('page.act').at(-1)?.step?.files, [file])
    })

    await t.test('what they build themself may be tried out freely', async () => {
      const page = await visit('http://localhost:5173/')
      const { asked, said } = await ask([['look_at_page', { page }]])
      const tried = await ask([
        [
          'use_page',
          {
            page,
            steps: [
              { do: 'type', on: 2, text: 'test1234' },
              { do: 'click', on: 1 }
            ]
          }
        ]
      ])
      assert.deepEqual([...asked, ...tried.asked], [])
      assert.equal(said[0].status, 'result')
      assert.match(tried.said[0].message, /^1\. ok\n2\. ok$/)
    })

    await t.test('a step that leads to another private place stops there', async () => {
      const page = (await tabOf('https://news.example/')).id.slice(0, 6)
      forget()
      next = { to: 'https://mail.example/' }
      const led = await ask(
        [['use_page', { page, steps: [{ do: 'click', on: 1 }] }]],
        [[may('mail.example'), 'no']]
      )
      assert.equal(led.said[0].status, 'refused')
      assert.equal(led.asked.length, 1)
      assert.equal(led.said[0].page, undefined)
      assert.equal(pc.of('page.act').at(-1)?.step?.do, 'back')
      pages.set(
        p + '/' + (await tabs()).tabs.find((tab) => tab.id.startsWith(page))!.id,
        web['https://news.example/']
      )
    })

    await t.test('what it read in private is not carried elsewhere unseen', async () => {
      const secret = '노트북 1,290,000원 장바구니에 담긴 물건과 받는 주소 전부'
      const { asked, said } = await ask(
        [
          look('https://shop.example/cart'),
          look('https://forum.example/?q=' + encodeURIComponent(secret))
        ],
        [[/^forum\.example에 글 보내기$/, 'no']]
      )
      assert.equal(asked.length, 1)
      assert.equal(said[1].status, 'refused')
      // Without anything private in its head it is an ordinary search.
      web['https://forum.example/?q=' + encodeURIComponent(secret)] = web['https://forum.example/']
      const search = await ask([look('https://forum.example/?q=' + encodeURIComponent(secret))])
      assert.deepEqual([search.asked, search.said[0].status], [[], 'result'])
    })

    await t.test('the person can take the page over and hand it back', async () => {
      const page = await cart()
      const steps = [{ do: 'click', on: 2 }]
      next = Error('taken')
      const back = await ask(
        [['use_page', { page, steps }]],
        [[/^직접 하시는 동안 기다릴게요$/, 'go on']]
      )
      assert.match(back.said[0].message, /did something on the page themself and now says: go on/)
      assert.match(back.said[0].page, /What changed|노트북/)
      next = Error('taken')
      const mine = await ask(
        [['use_page', { page, steps }]],
        [[/^직접 하시는 동안 기다릴게요$/, 'stop']]
      )
      assert.match(mine.said[0].message, /goes on by themself/)
      next = Object.assign(Error('covered'), { cause: '쿠키를 모두 허용할까요?' })
      const covered = await ask([['use_page', { page, steps }]])
      assert.match(covered.said[0].message, /Something lies over it: "쿠키를/)
    })

    await t.test('it sees a page with its own eyes when it wants to', async () => {
      const page = await cart()
      const { said } = await ask([['look_at_page', { page, picture: true }]])
      assert.match(said[0].message, /^The picture is with it/)
      assert.deepEqual(said[0].seen, ['image image/jpeg ' + shot.length])
    })

    await t.test('a tab the person closes stays closed', async () => {
      const page = await cart()
      const { id } = await tabOf('https://shop.example/cart')
      const space = await tabs()
      const rest = { ...space, activeTabId: 'board', tabs: space.tabs.filter((tab) => tab.id !== id) }
      const closing = ask([
        ['quiet', ['look_at_page', { page }]],
        ['wait', 2200],
        ['use_page', { page, steps: [{ do: 'click', on: 2 }] }]
      ])
      await new Promise((resolve) => setTimeout(resolve, 1900))
      await owner.api(project + '/tabs', 'PUT', rest)
      const { said } = await closing
      assert.equal(said[0].status, 'refused')
      assert.deepEqual(pc.of('page.drop').at(-1)?.keys, [p + '/' + id])
      assert.equal(await tabOf('https://shop.example/cart'), undefined)
    })

    await t.test('what it has in hand can be watched from elsewhere', async () => {
      const sight = async (cookie: string) =>
        fetch(origin + project + '/companion/sight?width=480', { headers: { origin, cookie } })
      assert.equal((await sight(owner.cookie)).status, 204)
      const running = ask([look('https://news.example/'), ['wait', 600]])
      await new Promise((resolve) => setTimeout(resolve, 350))
      const seen = await sight(owner.cookie)
      assert.equal(seen.headers.get('content-type'), 'image/jpeg')
      assert.equal(seen.headers.get('x-aibo-hand'), '250,500')
      assert.deepEqual(Buffer.from(await seen.arrayBuffer()), shot)
      await running
      const stranger = await create()
      assert.equal(stranger.userId, owner.userId)
      assert.equal((await sight('')).status, 401)
      // The same picture is not sent twice.
      const name = seen.headers.get('x-aibo-sight')!
      const more = ask([look('https://news.example/'), ['wait', 600]])
      await new Promise((resolve) => setTimeout(resolve, 350))
      const url = origin + project + '/companion/sight?width=480&last=' + encodeURIComponent(name)
      const same = await fetch(url, { headers: { origin, cookie: owner.cookie } })
      assert.equal(same.status, 204)
      await more
    })

    await t.test('and used from there, by the person themself', async () => {
      const hand = (step: object, status = 200) =>
        owner.api(project + '/companion/hand', 'POST', step, status)
      const refused = async (step: object) => ((await hand(step, 409)) as { code: string }).code
      const tap = { do: 'tap', x: 500, y: 250 }
      assert.equal(await refused(tap), 'nothing_in_hand')
      const page = await visit('https://news.example/')
      const key = p + '/' + (await tabs()).tabs.find((tab) => tab.id.startsWith(page))!.id
      async function onThePhone() {
        await hand({ do: 'take', width: 393, height: 745 })
        const [lent] = pc.of('page.lend')
        assert.deepEqual([lent.key, lent.width, lent.height], [key, 393, 745])
        touched = { field: { kind: 'text', label: '아이디', value: '' } }
        assert.deepEqual(await hand(tap), touched)
        assert.deepEqual(pc.of('page.touch').at(-1)?.step, tap)
        await hand({ ...tap, x: 1200 }, 400)
        // Someone went on with it on the PC.
        touched = Error('not_yours')
        assert.equal(await refused({ do: 'type', text: 'handal' }), 'not_yours')
        await hand({ do: 'give' })
        assert.deepEqual(
          [pc.of('page.leave').at(-1)?.key, pc.of('page.leave').at(-1)?.person],
          [key, false]
        )
        return 'done'
      }
      const { said } = await ask(
        [['hand_over', { page, what: '로그인해 주세요' }]],
        [[/^로그인해 주세요$/, onThePhone]]
      )
      assert.equal(said[0].status, 'result')
      assert.equal(await refused(tap), 'nothing_in_hand')
      // Only the person this PC belongs to.
      const other = await fetch(origin + '/api/auth/register', {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Other',
          email: 'other@example.invalid',
          password: randomUUID()
        })
      })
      const { user } = await other.json()
      await db.rows(
        sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${user.id},'owner')`
      )
      const theirs = await fetch(origin + project + '/companion/hand', {
        method: 'POST',
        headers: {
          origin,
          'content-type': 'application/json',
          cookie: other.headers.get('set-cookie')!.split(';')[0]
        },
        body: JSON.stringify(tap)
      })
      assert.deepEqual([theirs.status, (await theirs.json()).code], [403, 'operator_only'])
    })
  }
)
