import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { localDay } from '../src/apps/clock.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'
import { excel, hangulFile, line, word } from './office-files.ts'

test(
  'Aibo reads and does what the person can read and do',
  { skip: process.platform === 'win32', timeout: 90000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-reads-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const { owner, project, base, p, w, db, origin } = await live(t, [
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])
    const { api } = owner
    const [{ folder }] = await db.rows<{ folder: string }>(
      sql`SELECT folder FROM project_areas WHERE project_id=${p} AND user_id=${owner.userId} AND id='main'`
    )
    const upload = async (path: string, name: string, bytes: Buffer | string) => {
      const form = new FormData()
      form.set('file', new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name))
      const res = await fetch(origin + path, {
        method: 'POST',
        headers: { cookie: owner.cookie, origin },
        body: form
      })
      assert.equal(res.status, 200)
      return (await res.json()) as { id: string }
    }
    let asked = 0
    /** One request, with each result of a tool as Aibo sees it. */
    async function ask(steps: [string, unknown][], more: object = {}, decision = 'allow') {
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
          prompt: JSON.stringify(steps),
          blockIds: [],
          ...more
        })
      })
      let last: any
      let undo = ''
      let rest = ''
      for await (const chunk of res.body!.pipeThrough(
        new TextDecoderStream()
      ) as unknown as AsyncIterable<string>) {
        const lines = (rest + chunk).split('\n')
        rest = lines.pop()!
        for (const row of lines.filter(Boolean)) {
          last = JSON.parse(row)
          if (last.type === 'undo') undo = last.id
          // Somebody else is there who would get to see a file of the person's folder.
          if (last.type === 'ask')
            await api(base + '/assistant/asks/' + last.id, 'POST', { answer: 'yes' }, 204)
          if (last.type !== 'read-access') continue
          asked++
          await api(base + '/assistant/read-access/' + last.id, 'POST', { decision })
        }
      }
      const said = String(last.result?.text ?? last.text ?? JSON.stringify(last))
      const results = said.split('\n').flatMap((row) => (row.startsWith('{"') ? [JSON.parse(row)] : []))
      return { said, results, first: results[0], undo, links: last.result?.links }
    }
    const takeBack = (id: string) => api(base + '/assistant/undo/' + id, 'POST', {}, 204)
    const issue = async (title: string, body: object = {}) =>
      (await api(project + '/issues', 'POST', { title, ...body })) as { id: string; issueKey: string }
    const read = (id: string) => api(base + '/issues/' + id)

    // Somebody else in the workspace, so that there is something to be read.
    const mate = randomUUID()
    await db.rows(
      sql`INSERT INTO users(id,email,name,password_hash) VALUES(${mate},'mate@example.invalid','지은','!')`
    )
    await db.rows(
      sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${mate},'member')`
    )
    const room = await api(base + '/channels', 'POST', { name: '디자인', projectId: p })
    const closed = await api(base + '/channels', 'POST', { name: '연봉', kind: 'private', projectId: p })
    let clock = Date.now() - 60000
    async function writes(channel: string, text: string, parent: string | null = null) {
      const id = randomUUID()
      await db.rows(sql`INSERT INTO messages(id,channel_id,parent_message_id,author_id,author_type,client_msg_id,content_md,created_at)
        VALUES(${id},${channel},${parent},${mate},'user',${id},${text},${new Date((clock += 1000)).toISOString()})`)
      await db.rows(sql`INSERT INTO read_cursors(user_id,channel_id,unread_count) VALUES(${owner.userId},${channel},1)
        ON CONFLICT(user_id,channel_id) DO UPDATE SET unread_count=read_cursors.unread_count+1`)
      return id
    }

    await t.test('the files of an issue, by the ids it reads there', async () => {
      const plan = await upload(
        project + '/files',
        '비밀번호 정책.docx',
        await word(line('비밀번호 정책', 'Heading1') + line('8자 이상, 예산 350000원'))
      )
      const costs = await upload(
        project + '/files',
        '비용.xlsx',
        await excel([
          ['항목', '금액'],
          ['서버', 90]
        ])
      )
      const minutes = await upload(project + '/files', '회의록.hwp', hangulFile(['음성은 가 안으로']))
      const one = await issue('비교하기', { attachmentIds: [plan.id, costs.id, minutes.id] })
      const seen = (await ask([['read', { things: [one.issueKey] }]])).first
      const files = [...seen.page.matchAll(/([^:·]+?), [\d.]+ [KM]?B \(([\w-]+)\)/g)]
      assert.deepEqual(
        new Set(files.map((m) => m[1].trim())),
        new Set(['비밀번호 정책.docx', '비용.xlsx', '회의록.hwp'])
      )
      const { page, status } = (await ask([['read', { things: files.map((m) => m[2]) }]])).first
      assert.equal(status, 'result')
      assert.match(page, /# 비밀번호 정책\n8자 이상, 예산 350000원/)
      assert.match(page, /2\t서버\t90/)
      assert.match(page, /음성은 가 안으로/)
      assert.equal(asked, 1)
      const found = (await ask([['find', { words: '비용', what: 'files' }]])).first.page
      assert.match(found, new RegExp(`^file 비용\\.xlsx · .* · issue ${one.issueKey} \\(`))
    })

    await t.test('a long file in parts, and never one that holds keys', async () => {
      const rows = Array.from({ length: 9000 }, (_, i) => `${i}번째 줄에 있는 기록`)
      await writeFile(join(folder, 'log.txt'), rows.join('\n'))
      await writeFile(join(folder, '.env'), 'KEY=markerX3')
      await writeFile(join(folder, 'secrets.ts'), 'export const holdsSecret = 1')
      const lines = (page: string) => page.split('\n').filter((x) => /번째/.test(x))
      let from: string | undefined
      const got: string[] = []
      do {
        const { page } = (await ask([['read', { things: ['log.txt'], from }]])).first
        got.push(...lines(page))
        from = /with from "(\d+)"/.exec(page)?.[1]
      } while (from)
      // Nothing is dropped and nothing comes twice.
      assert.deepEqual(got, rows)
      const { results } = await ask([
        ['read', { things: ['.env'] }],
        ['read', { things: ['../outside.txt'] }],
        ['read', { things: ['secrets.ts'] }]
      ])
      assert.match(results[0].page, /never read/)
      assert.match(results[1].page, /nothing called that/)
      assert.match(results[2].page, /holdsSecret/)
      assert.ok(!JSON.stringify(results).includes('markerX3'))
    })

    await t.test(
      'a file handed over is there with the request, and can go into the folder',
      async () => {
        const card = await upload(
          project + '/companion-files?requestId=' + randomUUID(),
          '메모.txt',
          '금요일까지 결정'
        )
        const { first } = await ask([['papers', '']], { blockIds: [card.id] })
        assert.match(first.papers, /=== 메모\.txt ===\n금요일까지 결정/)
        const { results } = await ask([
          ['save_file', { file: card.id, to: '메모.txt' }],
          ['save_file', { file: card.id, to: '메모.txt' }],
          ['save_file', { file: card.id, to: '../메모.txt' }]
        ])
        assert.deepEqual(
          results.map((r) => r.status),
          ['result', 'refused', 'refused']
        )
        assert.equal(await readFile(join(folder, '메모.txt'), 'utf8'), '금요일까지 결정')
        await ask([['open', { thing: '메모.txt' }]])
        const space = await api(project + '/tabs')
        assert.equal(
          space.tabs.find((x: { id: string }) => x.id === space.activeTabId).title,
          '메모.txt'
        )
      }
    )

    await t.test(
      'a conversation with who, when and what hangs at it, a private one after a yes',
      async () => {
        const root = await writes(room.id, '시안 두 개 중 어느 쪽이 좋아요?')
        await writes(room.id, '저는 가 안이요', root)
        await writes(closed.id, '연봉은 비밀이에요')
        const { results } = await ask([
          ['read', { things: ['#디자인'] }],
          ['read', { things: [root] }],
          ['find', { words: '가 안', what: 'messages' }],
          ['find', { words: '비밀', what: 'messages' }]
        ])
        const [all, thread, found, none] = results
        assert.match(
          all.page,
          new RegExp(
            `^=== #디자인 ===\n지은 [\\d-]+ [\\d:]+ \\(${root}\\): 시안 두 개 중 .*\n  \\(1 reply\\)$`
          )
        )
        assert.match(thread.page, /^=== #디자인, a thread ===\n[^]*시안[^]*\n지은 .*: 저는 가 안이요/)
        assert.match(found.page, /^message #디자인 · 지은 .*저는 가 안이요 \(/)
        assert.equal(none.page, undefined)
        assert.equal(none.status, 'result')
        const before = asked
        const refused = await ask([['read', { things: ['#연봉'] }]], {}, 'skip')
        assert.equal(refused.first.status, 'refused')
        assert.ok(!refused.said.includes('비밀이에요'))
        const allowed = await ask([['read', { things: ['#연봉'] }]], {}, 'once')
        assert.match(allowed.first.page, /비밀이에요/)
        assert.equal(asked, before + 2)
        // It read, the person did not.
        const [cursor] = await db.rows<{ n: number }>(
          sql`SELECT unread_count AS n FROM read_cursors WHERE channel_id=${room.id} AND user_id=${owner.userId}`
        )
        assert.equal(Number(cursor.n), 2)
      }
    )

    await t.test('the day at a glance, without what stands in a private room', async () => {
      const today = localDay(new Date())
      const late = await issue('늦은 일', { dueDate: '2020-01-02' })
      await issue('오늘 일', { dueDate: today })
      await issue('언젠가 할 일')
      const { first, said } = await ask([['whats_new', {}]])
      assert.match(first.page, new RegExp(late.issueKey + ' 늦은 일 · .* · overdue since 2020-01-02'))
      assert.ok(first.page.indexOf('늦은 일') < first.page.indexOf('오늘 일'))
      assert.doesNotMatch(first.page, /언젠가/)
      assert.match(first.page, /open project “드래곤”/)
      assert.match(first.page, /Unread messages:\n#디자인 지은/)
      assert.match(first.page, /Unread in private rooms:\n#연봉 · 1 unread/)
      assert.ok(!said.includes('비밀이에요'))
    })

    await t.test('an answer in the thread with a file, which goes back', async () => {
      const [{ id: parent }] = await db.rows<{ id: string }>(
        sql`SELECT id FROM messages WHERE channel_id=${room.id} AND parent_message_id IS NULL`
      )
      const [{ id: reply }] = await db.rows<{ id: string }>(
        sql`SELECT id FROM messages WHERE parent_message_id=${parent}`
      )
      const { first, undo } = await ask([
        ['send_message', { reply_to: reply, text: '가 안으로 갈게요', files: ['메모.txt'] }]
      ])
      assert.equal(first.status, 'result')
      const thread = () => api(`${base}/channels/${room.id}/messages?parentMessageId=${parent}`)
      const sent = (await thread()).at(-1)
      assert.deepEqual(
        [sent.authorType, sent.contentMd, sent.quote.excerpt, sent.attachments[0].filename],
        ['aibo', '가 안으로 갈게요', '저는 가 안이요', '메모.txt']
      )
      await takeBack(undo)
      assert.equal((await thread()).length, 1)
      const { results } = await ask([
        ['send_message', { channel: '없는 곳', text: '안녕' }],
        ['send_message', { channel: '디자인', text: '키 파일', files: ['.env'] }]
      ])
      assert.deepEqual(
        results.map((r) => r.status),
        ['refused', 'refused']
      )
      assert.deepEqual(results[0].data.channels, ['디자인', '연봉'])
    })

    await t.test('every field of an issue, its parts in one go, and back', async () => {
      const { first, undo } = await ask([
        [
          'write_issues',
          {
            issues: [
              {
                title: '비밀번호 재설정 화면',
                cycle: '1주차',
                start: '2030-01-02',
                due: '2030-01-09',
                assignees: ['me']
              },
              {
                title: '메일 보내기',
                parent: '#1',
                files: ['메모.txt'],
                links: ['https://example.invalid/a'],
                module: '로그인'
              }
            ]
          }
        ]
      ])
      const keys = [...String(first.page).matchAll(/^(DR-\d+) /gm)].map((m) => m[1])
      assert.equal(keys.length, 2, JSON.stringify(first))
      const [whole, part] = await Promise.all(
        keys.map(async (key) => {
          const [row] = await db.rows<{ id: string }>(sql`SELECT id FROM issues WHERE issue_key=${key}`)
          return read(row.id)
        })
      )
      assert.equal(whole.startDate, '2030-01-02')
      assert.deepEqual(whole.assigneeIds, [owner.userId])
      assert.equal(part.parentId, whole.id)
      assert.equal(part.attachments[0].filename, '메모.txt')
      const { results, undo: second } = await ask([
        ['read', { things: [whole.issueKey] }],
        ['read', { things: [part.issueKey] }],
        [
          'write_issues',
          {
            issues: [
              { key: whole.issueKey, related: [part.issueKey], start: null, cycle: null },
              {
                key: part.issueKey,
                files: ['-메모.txt'],
                links: ['https://example.invalid/b'],
                parent: null,
                archive: true
              }
            ]
          }
        ]
      ])
      assert.match(results[0].page, new RegExp(`Sub-issues: ${part.issueKey} 메일 보내기 \\(`))
      assert.match(results[0].page, /Cycle: 1주차/)
      assert.match(results[1].page, new RegExp(`Part of: ${whole.issueKey} 비밀번호 재설정 화면`))
      const changed = await read(part.id)
      assert.ok(changed.archivedAt && !changed.parentId && !changed.attachments.length)
      await takeBack(second)
      const back = await read(part.id)
      assert.deepEqual(
        [back.archivedAt, back.parentId, back.links, back.attachments.length],
        [null, whole.id, ['https://example.invalid/a'], 1]
      )
      assert.equal((await read(whole.id)).cycleId, whole.cycleId)
      await takeBack(undo)
      assert.deepEqual(await api(project + '/cycles'), [])
    })

    await t.test('cycles, labels and names, and back', async () => {
      const { undo } = await ask([
        [
          'set_up',
          {
            things: [
              { kind: 'cycle', name: '2주차', start: '2030-02-01', end: '2030-02-07' },
              { kind: 'label', name: '급함', color: '#ff0000' },
              { kind: 'channel', name: '디자인', rename: '디자인실' },
              { kind: 'project', name: '드래곤', rename: '달맞이' }
            ]
          }
        ]
      ])
      const { page } = (await ask([['read', { things: ['project'] }]])).first
      assert.match(page, /Name: 달맞이/)
      assert.match(page, /2주차 · 2030-02-01 to 2030-02-07 · 0 issues, 0 done/)
      assert.match(page, /Channels: .*디자인실/)
      await takeBack(undo)
      const again = (await ask([['read', { things: ['project'] }]])).first.page
      assert.match(again, /Name: 드래곤/)
      assert.match(again, /Cycles: none/)
      assert.match(again, /Labels: none/)
      assert.match(again, /Channels: .*디자인[,\n]/)
    })
  }
)
