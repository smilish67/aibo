import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { BoardCard } from '@aibo/protocol'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { useIssues } from '../src/assistant/issue-tools.ts'
import { postMessage } from '../src/assistant/post-message.ts'
import { installCharacters } from '../src/characters/index.ts'
import type { Actor } from '../src/contract.ts'
import { drawMap } from '../src/desk/documents.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agy.ts'
import { live } from './live.ts'

type Step = [string, unknown]
type Frame = { type: string; id?: string; result?: { text: string } }
test(
  'C1: a person can check what changed and take back a request from the conversation',
  { timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-changes-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const pc = {
      receive: undefined as unknown as (message: object) => Promise<void>,
      send(message: { op: string; ask?: number }) {
        if (message.ask)
          queueMicrotask(
            () =>
              void pc.receive({
                reply: message.ask,
                value: message.op === 'read' ? '검토 결과는 남색' : 'waiting'
              })
          )
      }
    }
    const { owner, p, w, ctx, db, project, base, origin, create } = await live(t, [
      async (c) => void c.app.decorate('pcTerminals', pc),
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])
    const { api } = owner
    const actor: Actor = {
      user: (await api('/api/auth/me')).user,
      role: 'owner',
      deviceId: owner.deviceId,
      workspaceId: w
    }
    const post = async (path: string, body: object, cookie = owner.cookie) =>
      fetch(origin + path, {
        method: 'POST',
        headers: { cookie, origin, accept: 'application/x-ndjson', 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000)
      })
    async function ask(steps: Step[], { id = randomUUID() as string, area = 'main' } = {}) {
      const res = await post(project + '/instructions?area=' + area, {
        id,
        projectId: p,
        blockIds: [],
        prompt: JSON.stringify(steps)
      })
      assert.equal(res.status, 200)
      const frames: Frame[] = []
      let rest = ''
      for await (const chunk of res.body!.pipeThrough(
        new TextDecoderStream()
      ) as unknown as AsyncIterable<string>) {
        const lines = (rest + chunk).split('\n')
        rest = lines.pop()!
        for (const line of lines.filter(Boolean)) {
          const frame = JSON.parse(line) as Frame
          frames.push(frame)
          if (frame.type === 'ask')
            await api(base + '/assistant/asks/' + frame.id, 'POST', { answer: 'no' }, 204)
        }
      }
      const last = frames.at(-1)!
      assert.equal(last.type, 'result', JSON.stringify(last).slice(0, 150))
      const text = last.result!.text
      const results = text
        .split('\n')
        .filter((row) => row.startsWith('{"'))
        .map((row) => JSON.parse(row))
      const undo = frames.findLast((f) => f.type === 'undo')?.id
      return { results, first: results[0], text, undo }
    }
    async function back(id?: string, cookie?: string) {
      assert.equal(typeof id, 'string')
      const res = await post(base + '/assistant/undo/' + id, {}, cookie)
      await res.text()
      return res.status
    }
    const issue = async (title: string, fields: object = {}) =>
      api(project + '/issues', 'POST', { title, ...fields })
    const path = (id: string) => base + '/issues/' + id
    const issues = () =>
      api(project + '/issues') as Promise<{ id: string; title: string; issueKey: string }[]>
    const make = (...issues: object[]) => ask([['create_issues', { issues }]])
    const change = (...issues: object[]) => ask([['change_issues', { issues }]])
    const docs = project + '/documents'
    const doc = (title: string) => api(docs, 'POST', { title, initialText: '검토 중', mode: 'edgeless' })
    const second = await create()
    await t.test(
      'C1: undo reverses two successive edits of the same issue in a single request',
      async () => {
        const { id, issueKey: key } = await issue('발표')
        const { undo } = await ask([
          ['change_issues', { issues: [{ key, priority: 'urgent' }] }],
          ['change_issues', { issues: [{ key, title: '발표 준비' }] }]
        ])
        assert.equal((await api(path(id))).title, '발표 준비')
        const status = await back(undo)
        const row = await api(path(id))
        assert.deepEqual([status, row.title, row.priority], [204, '발표', 'none'])
      }
    )
    await t.test(
      'C2: undo leaves a later title alone and takes back an independent priority change',
      async () => {
        const { id, issueKey: key } = await issue('첫 제목')
        const { undo } = await change({ key, priority: 'high', title: '중간 제목' })
        await second.api(path(id), 'PATCH', { title: '직접 고친 제목' })
        const status = await back(undo)
        const row = await api(path(id))
        assert.deepEqual([status, row.title, row.priority], [409, '직접 고친 제목', 'none'])
      }
    )
    await t.test(
      'C2: undo keeps an issue that a person has worked on since Aibo created it',
      async () => {
        const { undo } = await make({ title: '안내 초안' })
        const row = (await issues()).find((i) => i.title === '안내 초안')!
        await second.api(path(row.id), 'PATCH', { descriptionMd: '직접 쓴 안내문' })
        const status = await back(undo)
        assert.deepEqual([status, (await issues()).some((i) => i.id === row.id)], [409, true])
      }
    )
    await t.test('C2: an already deleted first issue does not strand the rest of a batch', async () => {
      const { undo } = await make({ title: '첫째 시안' }, { title: '둘째 시안' })
      const one = (await issues()).find((i) => i.title === '첫째 시안')!
      await api(path(one.id), 'DELETE')
      await back(undo)
      assert.equal(
        (await issues()).some((i) => i.title === '둘째 시안'),
        false
      )
    })
    await t.test('C2: undo of a document rename respects a newer title', async () => {
      const { id } = await doc('오늘 안건')
      const { undo } = await ask([['rename', { kind: 'document', name: '오늘 안건', to: '오늘 회의' }]])
      const url = docs + '/' + id
      const current = await api(url)
      assert.equal(current.title, '오늘 회의')
      await second.api(url, 'PUT', { revision: current.revision, title: '최종 회의록' })
      const status = await back(undo)
      assert.deepEqual([status, (await api(url)).title], [409, '최종 회의록'])
    })
    await t.test('C2: undo of a move keeps the position and size chosen afterwards', async () => {
      const { id } = await doc('첫 화면')
      const read = async () => ((await api(project + '/board')) as BoardCard[]).find((c) => c.id === id)!
      const { undo } = await ask([['arrange_canvas', { cards: [{ id, x: 100, y: 210 }] }]])
      const moved = await read()
      assert.equal(moved.x, 100)
      await second.api(project + '/board/' + id, 'PUT', { ...moved, x: 750, width: 475 })
      const status = await back(undo)
      const now = await read()
      assert.deepEqual([status, now.x, now.width], [409, 750, 475])
    })
    await t.test('C2: a label in use on a later issue survives undo of its creation', async () => {
      const name = '긴급'
      const { undo } = await ask([['change_groups', { groups: [{ kind: 'label', name }] }]])
      const label = (await api(project + '/labels')).find((l: { name: string }) => l.name === name)
      const { id } = await second.api(project + '/issues', 'POST', {
        title: '뒤에 만든 일',
        labelIds: [label.id]
      })
      const status = await back(undo)
      assert.deepEqual([status, (await api(path(id))).labelIds], [409, [label.id]])
    })
    await t.test('C6: undo reports that a deleted label could not be renamed back', async () => {
      const { id } = await api(project + '/labels', 'POST', { name: '기획', color: '#552299' })
      const { undo } = await ask([
        ['change_groups', { groups: [{ kind: 'label', name: '기획', rename: '계획' }] }]
      ])
      await second.api(project + '/labels/' + id, 'DELETE')
      assert.equal(await back(undo), 409)
    })
    await t.test('C4: refusing a batch leaves no unreported labels, modules or cycles', async () => {
      const before = await issues()
      const { first, undo } = await make(
        { title: '초기안', labels: ['남색'], cycle: '가을', module: '화면' },
        { title: '검토', assignees: ['없는 팀원'] },
        { title: '끝' }
      )
      assert.equal(first.status, 'refused')
      assert.equal((await issues()).length, before.length)
      const left = await Promise.all(
        ['labels', 'cycles', 'modules'].map(
          async (table) =>
            (await api(project + '/' + table)).filter((g: { name: string }) =>
              ['남색', '가을', '화면'].includes(g.name)
            ).length
        )
      )
      assert.deepEqual([undo, ...left], [undefined, 0, 0, 0])
    })
    await t.test('C4: refusing an invalid edit leaves an archived issue archived', async () => {
      const { id, issueKey: key } = await issue('보관된 회의', { startDate: '2032-02-29' })
      await api(path(id), 'PATCH', { archived: true })
      const { first, undo } = await change({ key, archive: false, dueDate: '2032-02-28' })
      assert.equal(first.status, 'refused')
      assert.deepEqual([!!(await api(path(id))).archivedAt, undo], [true, undefined])
    })
    await t.test(
      'C4: a cycle, a self reference and a reversed date are refused while valid siblings are saved',
      async () => {
        const { id, issueKey: key } = await issue('계획표', { startDate: '2032-02-29' })
        const child = await issue('계획표 검토', { parentId: id })
        const { first, undo } = await change(
          { key, parent: child.issueKey },
          { key, addRelated: [key] },
          { key, dueDate: '2032-02-28' },
          { key: child.issueKey, priority: 'urgent' }
        )
        assert.deepEqual(
          first.data.map((r: { refused?: string }) => !!r.refused),
          [true, true, true, false]
        )
        const row = await api(path(id))
        assert.deepEqual([row.parentId, row.relatedIds, row.dueDate], [null, [], null])
        assert.equal((await api(path(child.id))).priority, 'urgent')
        assert.equal(await back(undo), 204)
        assert.equal((await api(path(child.id))).priority, 'none')
      }
    )
    await t.test(
      'C4: fifty issues, an impossible leap day and blank or oversized titles fail before any write',
      async () => {
        const before = await issues()
        const batch = Array.from({ length: 50 }, (_, i) => ({ title: i === 24 ? '   ' : '자료 ' + i }))
        for (const data of [
          batch,
          [{ title: '달력', dueDate: '2031-02-29' }],
          [{ title: '   ' }],
          [{ title: '가'.repeat(10000) }]
        ]) {
          const { first } = await make(...data)
          assert.equal(first.status, 'refused')
        }
        assert.equal((await issues()).length, before.length)
      }
    )
    await t.test(
      'C4: simultaneous retries create one issue and only one device can take it back',
      async () => {
        const id = randomUUID()
        const send = () => ask([['create_issues', { issues: [{ title: '별빛 🪐' }] }]], { id })
        const both = await Promise.all([send(), send()])
        assert.equal((await issues()).filter((i) => i.title === '별빛 🪐').length, 1)
        const undo = both.find((r) => r.undo)?.undo
        assert.deepEqual((await Promise.all([back(undo), back(undo, second.cookie)])).sort(), [204, 410])
        assert.equal(
          (await issues()).some((i) => i.title === '별빛 🪐'),
          false
        )
      }
    )
    await t.test(
      'C4: retrying an identical request after sixteen minutes still creates just one issue',
      async (t) => {
        const id = randomUUID()
        const send = () => ask([['create_issues', { issues: [{ title: '한 번만' }] }]], { id })
        await send()
        const now = Date.now()
        t.mock.method(Date, 'now', () => now + 16 * 60000)
        await send()
        assert.equal((await issues()).filter((i) => i.title === '한 번만').length, 1)
      }
    )
    const room = async (name: string) => {
      const { id } = await api(base + '/channels', 'POST', { name, projectId: p })
      return base + '/channels/' + id + '/messages'
    }
    await t.test(
      'C4: if the second file vanishes, the first does not remain staged for a message that failed',
      async () => {
        const channel = '도안'
        const url = await room(channel)
        await assert.rejects(
          postMessage(
            ctx,
            actor,
            p,
            randomUUID(),
            { channel, text: '시안입니다.' },
            {
              enclosed: [
                { name: '초안.txt', read: async () => Buffer.from('초안') },
                { name: '없음.txt', read: async () => undefined }
              ]
            }
          ),
          { code: 'file_not_found' }
        )
        assert.equal((await api(url)).length, 0)
        assert.equal(
          (
            await db.rows(
              sql`SELECT id FROM attachments WHERE filename='초안.txt' AND message_id IS NULL`
            )
          ).length,
          0
        )
      }
    )
    await t.test(
      'C6: a retry with a different attachment cannot say the new file was sent',
      async () => {
        const channel = '문서 전달'
        const url = await room(channel)
        const id = randomUUID()
        const send = (name: string) =>
          postMessage(
            ctx,
            actor,
            p,
            id,
            { channel, text: '참고하세요.' },
            { enclosed: [{ name, read: async () => Buffer.from(name) }] }
          )
        await send('가.txt')
        const retry = await send('나.txt').catch((e) => {
          assert.equal(e.code, 'idempotency_conflict')
          return { refused: true }
        })
        const messages = await api(url)
        assert.equal(messages.length, 1)
        assert.deepEqual([messages[0].attachments[0].filename, !!retry.refused], ['가.txt', true])
      }
    )
    await t.test(
      'C2: replies prevent unsending a thread and a deleted target cannot receive a new reply',
      async () => {
        const channel = '의견'
        const url = await room(channel)
        const gone = await api(url, 'POST', { contentMd: '임시 글' })
        await api(url + '/' + gone.id, 'DELETE')
        const { results, undo } = await ask([
          ['send_message', { reply_to: gone.id, text: '잘못된 답글' }],
          ['send_message', { channel, text: '의견 주세요.' }]
        ])
        assert.equal(results[0].status, 'refused')
        const parentMessageId = results[1].data.id
        await second.api(url, 'POST', { contentMd: '좋아요.', parentMessageId })
        assert.equal(await back(undo), 409)
        assert.equal((await api(url + '?parentMessageId=' + parentMessageId))[0].contentMd, '좋아요.')
      }
    )
    await t.test(
      'C5: losing write access after a label is made prevents the next issue insert',
      async () => {
        const publish = ctx.security.publish
        let revoked = false
        const role = (value: string) =>
          db.rows(
            sql`UPDATE workspace_members SET role=${value} WHERE workspace_id=${w} AND user_id=${owner.userId}`
          )
        ctx.security.publish = async (to, event) => {
          await publish(to, event)
          if (!revoked && event.type === 'project:changed') {
            await role('guest')
            revoked = true
          }
        }
        try {
          await useIssues(
            ctx,
            actor,
            p,
            { name: 'create_issues', args: { issues: [{ title: '공개 전', labels: ['시험용'] }] } },
            {},
            () => {}
          ).catch((e) => assert.equal(e.code, 'forbidden'))
          assert.equal(revoked, true)
          await api(project + '/issues', 'POST', { title: '금지' }, 403)
          assert.equal(
            (await issues()).some((i) => i.title === '공개 전'),
            false
          )
        } finally {
          ctx.security.publish = publish
          await role('owner')
        }
      }
    )
    await t.test(
      'C1: one undo removes both the document and the issue made in one request',
      async () => {
        const name = '자료 정리'
        const { undo } = await ask([
          ['create', { resource: 'document', name, content: '필요한 자료 목록' }],
          ['create_issues', { issues: [{ title: '자료 요청' }] }]
        ])
        const visible = async () => [
          (await api(docs)).some((d: { title: string }) => d.title === name),
          (await issues()).some((i) => i.title === '자료 요청')
        ]
        assert.deepEqual(await visible(), [true, true])
        assert.equal(await back(undo), 204)
        assert.deepEqual(await visible(), [false, false])
      }
    )
    await t.test(
      'C3: research cannot substitute an unrelated page when the requested map is missing',
      async () => {
        const { id } = await doc('바다 조사')
        await drawMap(ctx, actor, p, id, { state: 'done', branches: [] }, true)
        const original = await api(docs + '/' + id)
        // The stand-in exits on this direction before producing any links for preview.
        await ask([
          [
            'research',
            {
              question: '산 조사',
              continue: '사라진 조사',
              directions: [{ title: '고장', look_for: '높이' }]
            }
          ],
          ['research_results', {}],
          ['conclude_research', { conclusion: '산을 조사한 결론', branches: [] }]
        ])
        const current = await api(docs + '/' + id)
        assert.deepEqual([current.revision, current.plainText], [original.revision, original.plainText])
      }
    )
    await t.test('C4: a stale document revision cannot erase what a person saved', async () => {
      const title = '시작 시간'
      const { id } = await doc(title)
      const { revision } = await api(docs + '/' + id)
      await second.api(docs + '/' + id, 'PUT', { revision, title: '옮긴 시간' })
      const { first } = await ask([
        ['edit_document', { title: '옮긴 시간', mode: 'replace', content: '수정안', revision }]
      ])
      assert.equal(first.status, 'refused')
      const current = await api(docs + '/' + id)
      assert.deepEqual([current.title, current.plainText], ['옮긴 시간', '검토 중'])
    })
    const startSession = async (title: string) => {
      const id = randomUUID()
      const { first } = await ask([['start_session', { title, task: '목록 검토' }]], { id })
      assert.equal(first.status, 'result', first.message)
      const tabId = first.data.id as string
      await pc.receive({
        change: {
          target: { projectId: p, areaId: 'main', tabId },
          alive: true,
          used: true,
          worked: true,
          state: 'done',
          say: '검토 결과는 남색'
        }
      })
      return { tabId, id }
    }
    await t.test(
      'L5: session news waits for the originating area and reaches it only once',
      async () => {
        const { id: area } = await api(project + '/areas', 'POST', { name: '교정' })
        await startSession('검토')
        const news = (area: string, status: number) =>
          api(project + '/companion?area=' + area, 'POST', { action: 'news', id: randomUUID() }, status)
        await news(area, 404)
        assert.equal((await news('main', 200)).text, '소식을 들었어요.')
        await news('main', 404)
        assert.match((await ask([['heard', 0]])).text, /검토 결과는 남색/)
        assert.doesNotMatch((await ask([['heard', 0]], { area })).text, /검토 결과는 남색/)
      }
    )
    await t.test(
      'L5: a rejected delivery leaves session news available for the next request',
      async () => {
        const { id } = await startSession('마지막 검토')
        const response = await post(project + '/companion', { action: 'news', id })
        assert.match(await response.text(), /idempotency_conflict/)
        const retry = await post(project + '/companion', { action: 'news', id: randomUUID() })
        const text = await retry.text()
        assert.equal(retry.status, 200)
        assert.match(text, /소식을 들었어요/)
      }
    )
  }
)
