import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { test } from 'node:test'
import type { AssistantLink, BoardCard, Issue } from '@aibo/protocol'
import type { Actor } from '../src/contract.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { createAnchor } from '../src/desk/tabs.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

type Said = { text: string; links: string[]; undo?: { id: string; text: string } }

test(
  'Aibo changes what it is asked to, and all of it goes back',
  { skip: process.platform === 'win32', timeout: 90000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-hands-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const { owner, create, project, base, p, w, ctx, origin } = await live(t, [
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])
    const undo = (id: string, status = 204, by = owner) =>
      by.api(base + '/assistant/undo/' + id, 'POST', {}, status)
    type Frame = { type: string; id: string; text: string }
    let hear: (frame: Frame) => unknown = () => {}
    const ask = (...steps: [string, unknown][]) => tell({}, ...steps)
    async function tell(more: object, ...steps: [string, unknown][]): Promise<Said> {
      const res = await fetch(origin + project + '/instructions', {
        method: 'POST',
        headers: {
          cookie: owner.cookie,
          origin,
          accept: 'application/x-ndjson',
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          id: randomUUID(),
          projectId: p,
          blockIds: [],
          prompt: JSON.stringify(steps),
          ...more
        })
      })
      const frames = []
      for await (const line of createInterface(Readable.fromWeb(res.body as ReadableStream))) {
        if (!line) continue
        frames.push(JSON.parse(line))
        await hear(frames.at(-1))
      }
      const { text, links = [] } = frames.at(-1).result ?? frames.at(-1)
      return {
        text,
        links: (links as AssistantLink[]).map((link) => link.label),
        undo: frames.findLast((f) => f.type === 'undo')
      }
    }
    const issue = async (key: string) =>
      ((await owner.api(project + '/issues')) as Issue[]).find((i) => i.issueKey === key)
    const cards = async () =>
      ((await owner.api(project + '/board')) as BoardCard[]).map((c) => String(c.payload.title)).sort()

    await t.test('new issues, with labels that did not exist', async () => {
      const said = await ask([
        'write_issues',
        {
          issues: [
            {
              title: '버튼이 두 번 눌림',
              description: '- [ ] 원인 찾기\n- [ ] 버튼 잠그기',
              labels: ['버그', '급함']
            },
            { title: '문구 다듬기', state: '진행 중', due: '2026-12-24' }
          ]
        }
      ])
      assert.deepEqual(said.links, ['DR-1 · 버튼이 두 번 눌림', 'DR-2 · 문구 다듬기'])
      assert.equal(said.undo?.text, '이슈 2개를 만들었어요')
      assert.equal((await issue('DR-1'))?.labelIds?.length, 2)
      assert.equal((await owner.api(project + '/labels')).length, 2)
      const states = await owner.api(project + '/states')
      const started = states.find((s: { name: string }) => s.name === '진행 중').id
      assert.equal((await issue('DR-2'))?.stateId, started)
    })

    await t.test('many at once, and one tap takes all of it back', async () => {
      const before = [await issue('DR-1'), await issue('DR-2')]
      const said = await ask([
        'write_issues',
        {
          issues: [
            {
              key: 'DR-1',
              changes: [{ old: '- [ ] 원인 찾기', new: '- [x] 원인 찾기' }],
              priority: 'urgent',
              labels: ['화면', '-급함'],
              assignees: ['me'],
              comment: '원인은 **두 번 묶인 이벤트**예요.'
            },
            { key: 'DR-2', title: '첫 화면 문구 다듬기', state: 'completed', due: null },
            { key: 'DR-9', state: 'completed' }
          ]
        }
      ])
      assert.match(said.text, /DR-9: refused, There is no issue DR-9 in this project\./)
      assert.deepEqual(said.links, ['DR-1 · 버튼이 두 번 눌림', 'DR-2 · 첫 화면 문구 다듬기'])
      assert.equal(said.undo?.text, '이슈 2개를 바꿨어요')
      const [one, two] = [await issue('DR-1'), await issue('DR-2')]
      assert.equal(one?.descriptionMd, '- [x] 원인 찾기\n- [ ] 버튼 잠그기')
      assert.equal(one?.priority, 'urgent')
      assert.equal(one?.assigneeId, owner.userId)
      const names = new Map(
        (await owner.api(project + '/labels')).map((l: { id: string; name: string }) => [l.id, l.name])
      )
      assert.deepEqual(one?.labelIds?.map((id) => names.get(id)).sort(), ['버그', '화면'])
      assert.deepEqual([two?.title, two?.dueDate], ['첫 화면 문구 다듬기', null])
      const comments = base + '/issues/' + one!.id + '/comments'
      const [comment] = await owner.api(comments)
      assert.equal(comment.authorType, 'aibo')
      const read = await ask(['read', { things: ['DR-1'] }])
      assert.match(read.text, /Labels: 버그, 화면[^]*원인은 \*\*두 번 묶인/)

      const stranger = await create(false)
      await undo(randomUUID(), 410, stranger)
      await undo(said.undo!.id)
      for (const [i, key] of ['DR-1', 'DR-2'].entries()) {
        const { updatedAt: _, ...now } = (await issue(key))!
        const { updatedAt: __, ...old } = before[i]!
        assert.deepEqual(
          { ...now, labelIds: now.labelIds?.sort() },
          { ...old, labelIds: old.labelIds?.sort() }
        )
      }
      assert.deepEqual(await owner.api(comments), [])
      assert.equal((await owner.api(project + '/labels')).length, 2, 'the new label is gone too')
      await undo(said.undo!.id, 410)
      const next = await ask(['told', 0])
      assert.match(next.text, /The user took back what you had done: 이슈 2개를 바꿨어요/)
      assert.doesNotMatch((await ask(['told', 0])).text, /The user took back/)
    })

    await t.test('what cannot be meant is not done', async () => {
      const same = await issue('DR-1')
      const said = await ask([
        'write_issues',
        {
          issues: [
            { key: 'DR-1', changes: [{ old: '- [ ]', new: '- [x]' }] },
            { key: 'DR-1', state: '검토 중' },
            { key: 'DR-1', comment: 'AWS_SECRET_ACCESS_K¦EY=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY' }
          ]
        }
      ])
      assert.match(said.text, /does not stand there|stands there 2 times|not stand there/)
      assert.match(said.text, /States here: 백로그, 예정, 진행 중, 확인해 주세요, 완료, 취소/)
      assert.match(said.text, /looks like it holds a secret/)
      assert.equal(said.undo, undefined)
      assert.deepEqual(await issue('DR-1'), same)
    })

    await t.test('what the person changed since stays', async () => {
      const said = await ask(['write_issues', { issues: [{ key: 'DR-1', priority: 'low' }] }])
      const { id } = (await issue('DR-1'))!
      await owner.api(base + '/issues/' + id, 'PATCH', { priority: 'high' })
      await undo(said.undo!.id, 409)
      assert.equal((await issue('DR-1'))?.priority, 'high')
    })

    await t.test('an issue goes into the bin and comes back at a word', async () => {
      const gone = await ask(['write_issues', { issues: [{ key: 'DR-2', bin: true }] }])
      assert.equal(gone.undo?.text, '이슈 1개를 지웠어요')
      assert.equal(await issue('DR-2'), undefined)
      assert.match((await ask(['take_back', {}])).text, /It is as it was before/)
      assert.equal((await issue('DR-2'))?.title, '문구 다듬기')
      await undo(gone.undo!.id, 410)
    })

    await t.test('cards leave the canvas, move and return', async () => {
      async function add(name: string) {
        const form = new FormData()
        form.set('file', new File(['자료'], name))
        const res = await fetch(origin + project + '/companion-files?requestId=' + randomUUID(), {
          method: 'POST',
          headers: { cookie: owner.cookie, origin },
          body: form
        })
        return (await res.json()) as BoardCard
      }
      const { id: blank } = await owner.api(project + '/documents', 'POST', { title: '' })
      const memo = await add('메모.txt')
      const other = await add('회의록.txt')
      const read = await ask(['read', { things: ['제목 없음'] }])
      assert.doesNotMatch(read.text, /"status":"refused"/)

      const all = await cards()
      const said = await ask(['put_away', { cards: [blank, memo.id, 'none'] }])
      assert.equal(said.undo?.text, '카드 2개를 치웠어요')
      assert.deepEqual(await cards(), ['회의록.txt'])
      assert.match((await ask(['put_away', { cards: [memo.id] }])).text, /"status":"refused"/)
      await undo(said.undo!.id)
      assert.deepEqual(await cards(), all)

      const place = async () => {
        const card = ((await owner.api(project + '/board')) as BoardCard[]).find(
          (c) => c.id === other.id
        )!
        return [card.x, card.y, card.width, card.height]
      }
      const old = await place()
      const moved = await ask([
        'arrange_canvas',
        { cards: [{ id: other.id, x: 900, y: 700, width: 500 }] }
      ])
      assert.equal(moved.undo?.text, '카드 1개를 옮겼어요')
      assert.deepEqual((await place()).slice(0, 3), [900, 700, 500])
      const past = (await ask(['echo', 'can_be_undone'])).text.split('\n').map((row) => JSON.parse(row))
      assert.deepEqual(
        past.map((x) => x.did),
        ['이슈 2개를 만들었어요', '카드 1개를 옮겼어요']
      )
      assert.match((await ask(['take_back', { n: 0 }])).text, /Nothing like that/)
      await ask(['take_back', { n: past[1].n }])
      assert.deepEqual(await place(), old)
    })

    await t.test('what it rewrote goes back, a page as well as a view', async () => {
      await ask(['write_document', { title: '회의', text: '금요일에 만나요.' }])
      const text = async () => (await ask(['read', { things: ['회의'] }])).text
      const said = await ask([
        'edit_document',
        { document: '회의', changes: [{ old: '금요일', new: '월요일' }] }
      ])
      assert.equal(said.undo?.text, '문서 1개를 고쳤어요')
      assert.match(await text(), /월요일에 만나요/)
      await undo(said.undo!.id)
      assert.match(await text(), /금요일에 만나요/)

      const views = async () =>
        ((await owner.api(project + '/board')) as BoardCard[]).filter(
          (c) => c.payload.artifactType === 'view'
        )
      const versions = new Map<string, unknown>()
      /** A window of the person that draws whatever comes. */
      const window = setInterval(async () => {
        for (const { id, payload } of await views()) {
          if (versions.get(id) === payload.view) continue
          versions.set(id, payload.view)
          const unread = payload.view === 1 && ['Something is drawn across “처음”']
          const seen = { version: payload.view, height: 200, ...(unread && { unread }) }
          await owner.api(project + '/views/' + id + '/drawn', 'POST', seen)
        }
      }, 50)
      try {
        const built = await ask(['make_view', { title: '점수판', html: '<p>처음</p>' }])
        assert.equal(built.undo, undefined, 'a new view is only taken off the canvas')
        // Aibo cannot see the page. What a person would see at once is told to it.
        assert.match(built.text, /not all of its writing can be read.*drawn across “처음”/)
        const [{ id }] = await views()
        const source = async () => (await ask(['read', { things: [id] }])).text
        assert.doesNotMatch(await source(), /without the ready parts/)
        const changed = await ask(
          ['edit_view', { id, title: '새 점수판', changes: [{ old: '처음', new: '다음' }] }],
          ['edit_view', { id, changes: [{ old: '다음', new: '그다음' }] }]
        )
        assert.equal(changed.undo?.text, '뷰 1개를 고쳤어요')
        assert.match(changed.text, /drew without errors/)
        assert.doesNotMatch(changed.text, /can be read/)
        // A closed page has no dialogs, so a button that asks with one would do nothing.
        const asks = await ask(['make_view', { title: '메모판', html: '<b onclick="confirm(1)">x</b>' }])
        assert.match(asks.text, /confirm does nothing in a view/)
        // Nor would a player from outside, which Aibo shouldn't call finished.
        const film = await ask([
          'make_view',
          { title: '영상', html: '<iframe src="https://a.example">' }
        ])
        assert.match(film.text, /but iframe stays empty in a view\. Lead there with aibo\.open/)
        assert.match(await source(), /새 점수판.*그다음/)
        // What they press or enter there is said to Aibo with their next words, once.
        const enter = (value: unknown) =>
          owner.api(project + '/views/' + id + '/state', 'PUT', { value })
        await enter({ picked: '두 번째 안' })
        const knows = async () =>
          (await ask(['echo', 'views_on_canvas'])).text
            .split('\n')
            .map((row) => JSON.parse(row))
            .find((view) => view.id === id).entered
        assert.deepEqual(await knows(), { picked: '두 번째 안' })
        assert.equal(await knows(), undefined)
        // A password that is a number leaves a hole where JSON wants a value.
        await enter({ password: 12345678, picked: '첫 번째 안' })
        assert.match(await knows(), /"password":\[[^"]+\],"picked":"첫 번째 안"/)
        await enter({ picked: '두 번째 안' })
        await knows()
        assert.match(await source(), /chosen or entered in it[^]*두 번째 안[^]*그다음/)
        // What is long is not told whole. It stands in the view.
        await enter({ list: Array.from({ length: 400 }, (_, n) => '항목 ' + n) })
        const long = await knows()
        assert.ok(typeof long === 'string' && long.length < 900 && long.includes('항목 3'))
        assert.match(await source(), /항목 399/)
        await undo(changed.undo!.id)
        assert.match(await source(), /점수판[^]*처음/)
      } finally {
        clearInterval(window)
      }
    })

    await t.test('what goes back while Aibo is still at it stays back', async () => {
      const { title } = (await issue('DR-1'))!
      const change = (to: string): [string, unknown] => [
        'write_issues',
        { issues: [{ key: 'DR-1', title: to }] }
      ]
      const ways: Frame[] = []
      hear = async (frame) => {
        if (frame.type !== 'undo') return
        ways.push(frame)
        if (ways.length === 1) await undo(frame.id)
      }
      const said = await ask(
        change('성급한 제목'),
        ['wait', 500],
        ['read', { things: ['DR-1'] }],
        change('다음 제목'),
        ['read', { things: ['DR-1'] }]
      )
      hear = () => {}
      // It is told once, with the next thing it looks at.
      assert.equal(said.text.split('The user has just taken back').length, 2)
      assert.match(said.text, /taken back what you did in this request \(이슈 1개를 바꿨어요\)/)
      // Something new after that has a way back of its own.
      assert.equal(new Set(ways.map((way) => way.id)).size, 2)
      assert.equal((await issue('DR-1'))!.title, '다음 제목')
      await undo(ways[1].id)
      assert.equal((await issue('DR-1'))!.title, title)
    })

    await t.test('one that begins anew hears as well what was taken back', async () => {
      const said = await ask(['write_issues', { issues: [{ key: 'DR-1', title: '잠깐' }] }])
      await undo(said.undo!.id)
      await owner.api(base + '/assistant/speaking', 'PUT', { language: 'ja', subtitles: 'both' })
      const { text } = await ask(['told', 0])
      assert.match(text, /^"Project: [^]*The user took back what you had done: 이슈 1개를 바꿨어요/)
    })

    await t.test('what is handed over is looked into by Aibo itself, and leaves no card', async () => {
      const { user } = await owner.api('/api/auth/me')
      const actor = { user, workspaceId: w, role: 'owner', deviceId: owner.deviceId } as Actor
      // As an earlier version left it.
      await createAnchor(ctx, actor, p, { title: '옛 작업', goalPrompt: '옛 작업' })
      const { id } = (await issue('DR-1'))!
      const [room] = await owner.api(base + '/channels')
      const channel =
        room ?? (await owner.api(base + '/channels', 'POST', { name: '대화', kind: 'public' }))
      const message = await owner.api(base + '/channels/' + channel.id + '/messages', 'POST', {
        contentMd: '이 이야기 좀 봐 줘',
        clientMsgId: randomUUID()
      })
      const seen: [string, unknown] = ['echo', 'looking_at']
      const before = await cards()
      assert.match((await tell({ delegation: { kind: 'issue', id } }, seen)).text, /"issue":"DR-1 /)
      assert.match((await tell({ delegation: { kind: 'thread', id: message.id } }, seen)).text, /thread/)
      assert.deepEqual(await cards(), before)
      assert(!before.includes('옛 작업'))
    })

    await t.test(
      'an answer leads to what it changed and names, not to all it looked through',
      async () => {
        for (const name of ['요금 비교', '이름 후보', '출시 계획'])
          await ask(['write_document', { title: name, text: '# ' + name }])
        const find: [string, unknown] = ['quiet', ['find', { what: 'documents' }]]
        const issues: [string, unknown] = ['quiet', ['find', { what: 'issues' }]]
        const said = async (text: string) => (await ask(find, issues, ['say', text])).links
        assert.deepEqual(await said('정리할 것은 없어요.'), [])
        assert.deepEqual(await said('‘이름 후보’에 적어 두었어요.'), ['이름 후보'])
        assert.deepEqual(await said('버튼이  두 번 눌림부터 고치면 돼요.'), ['DR-1 · 버튼이 두 번 눌림'])
        const mixed = await ask(
          find,
          ['quiet', ['write_issues', { issues: [{ key: 'DR-2', priority: 'low' }] }]],
          ['say', '출시 계획에 맞춰 낮췄어요.']
        )
        assert.deepEqual(mixed.links, ['DR-2 · 문구 다듬기', '출시 계획'])
      }
    )
  }
)
