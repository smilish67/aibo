import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { localDay } from '../src/apps/clock.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

const day = (from: number) => localDay(new Date(Date.now() + from * 864e5))

test(
  'Aibo finds and reads what the person can see, and nothing else',
  { skip: process.platform === 'win32', timeout: 120000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-looking-'))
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
    let asked = 0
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
          if (last.type !== 'read-access') continue
          asked++
          await api(base + '/assistant/read-access/' + last.id, 'POST', { decision })
        }
      }
      const said = String(last.result?.text ?? last.text ?? JSON.stringify(last))
      const results = said.split('\n').flatMap((row) => (row.startsWith('{"') ? [JSON.parse(row)] : []))
      assert.equal(results.length, steps.length, said.slice(0, 300))
      return { said, results, first: results[0], undo }
    }
    const find = async (wanted: object) => (await ask([['find', wanted]])).first
    const page = async (wanted: object) => String((await find(wanted)).page ?? '')
    const read = async (...things: string[]) => (await ask([['read', { things }]])).first
    const issue = async (title: string, body: object = {}) =>
      (await api(project + '/issues', 'POST', { title, ...body })) as { id: string; issueKey: string }

    const mate = randomUUID()
    await db.rows(
      sql`INSERT INTO users(id,email,name,password_hash) VALUES(${mate},'mate@example.invalid','지은','!')`
    )
    await db.rows(
      sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${mate},'member')`
    )

    const social = await issue('소셜로그인 화면', {
      assigneeIds: [owner.userId],
      dueDate: day(-2),
      priority: 'high',
      descriptionMd: '카카오로 들어오는 화면'
    })
    const done = await issue('끝난 로그인 점검', { dueDate: day(-3) })
    const states = (await api(project + '/states')) as { id: string; stateGroup: string }[]
    await api(base + '/issues/' + done.id, 'PATCH', {
      stateId: states.find((s) => s.stateGroup === 'completed')!.id
    })
    const theirs = await issue('지은의 일', { assigneeIds: [mate], dueDate: day(0) })
    await api(base + '/issues/' + social.id + '/comments', 'POST', { bodyMd: '지문 인식도 넣기' })

    // Somewhere else, and things the second member keeps to themselves.
    const other = await api(base + '/projects', 'POST', { name: '정원', keyPrefix: 'GD' })
    await api(base + '/projects/' + other.id + '/issues', 'POST', { title: '장미 로그인' })
    await api(base + '/projects/' + other.id + '/documents', 'POST', { title: '장미 계획' })
    const elsewhere = await api(base + '/channels', 'POST', { name: '장미밭', projectId: other.id })
    await api(base + '/channels/' + elsewhere.id + '/messages', 'POST', {
      contentMd: '장미 로그인 이야기'
    })
    const room = randomUUID()
    await db.rows(sql`INSERT INTO channels(id,workspace_id,project_id,kind,name,created_by)
      VALUES(${room},${w},${p},'private','지은방',${mate})`)
    await db.rows(sql`INSERT INTO channel_members(channel_id,user_id) VALUES(${room},${mate})`)
    const hidden = randomUUID()
    await db.rows(sql`INSERT INTO messages(id,channel_id,author_id,author_type,client_msg_id,content_md)
      VALUES(${hidden},${room},${mate},'user',${hidden},'몰래 로그인 이야기')`)
    const card = randomUUID()
    await db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by,personal)
      VALUES(${card},${p},'material',${JSON.stringify({ title: '지은 로그인 메모', text: '몰래 적은 것' })},0,0,${mate},1)`)

    await t.test('part of a Korean word, the title first, comments too', async () => {
      const found = await page({ words: '로그인' })
      assert.match(
        found,
        new RegExp(
          `^${social.issueKey} 소셜로그인 화면 · .* · overdue since ${day(-2)} · high · 아이보$`,
          'm'
        )
      )
      assert.match(found, new RegExp(done.issueKey + ' 끝난 로그인 점검'))
      assert.match(await page({ words: '지문' }), /소셜로그인 화면 .*“.*지문 인식/)
      assert.match(await page({ words: '화면 카카오' }), /소셜로그인 화면/)
      const none = await find({ words: '우주선' })
      assert.deepEqual(
        [none.status, none.message, none.page],
        ['result', 'Nothing like that here.', undefined]
      )
      // Signs of the search itself are only letters.
      assert.equal((await find({ words: '%' })).page, undefined)
    })

    await t.test('issues by who, when and state', async () => {
      const mine = await page({ assignee: 'me' })
      assert.match(mine, /소셜로그인/)
      assert.doesNotMatch(mine, /지은의 일|끝난/)
      assert.equal((await find({ assignee: '지' })).status, 'refused')
      assert.match(await page({ assignee: '지은' }), /지은의 일/)
      const late = await page({ due: 'overdue', state: 'all' })
      assert.match(late, /소셜로그인/)
      assert.doesNotMatch(late, /끝난|지은의 일/)
      assert.match(await page({ due: 'today' }), /지은의 일/)
      assert.match(await page({ state: 'completed' }), /끝난 로그인 점검/)
      assert.match(await page({ state: '완료' }), /끝난 로그인 점검/)
      assert.match(await page({ priority: ['high'] }), /^DR-1 [^\n]*$/)
      const wrong = await find({ state: '없는 상태' })
      assert.equal(wrong.status, 'refused')
      assert.match(wrong.message, /진행 중.*완료/)
      assert.match((await find({ assignee: '누구' })).message, /Members: .*지은/)
      assert.match((await find({ label: '없음' })).message, /no label/)
      assert.equal((await find({ due: 'today', what: 'documents' })).status, 'refused')
    })

    await t.test('a long list in pages, best first', async () => {
      for (let i = 0; i < 23; i++) await issue('정리 ' + i)
      const first = await page({ words: '정리' })
      assert.equal(first.split('\n').length, 21)
      assert.match(first, /\n3 more\. Go on with from 21\.$/)
      const rest = await page({ words: '정리', from: 21 })
      assert.equal(rest.split('\n').length, 3)
      assert.equal(new Set([...first.split('\n').slice(0, 20), ...rest.split('\n')]).size, 23)
      assert.match((await find({ words: '정리', from: 99 })).message, /There are 23/)
      assert.match(await page({ what: 'issues' }), /more\. Go on with from 21\./)
    })

    await t.test(
      'a search stays in this project, and nobody else is looked over the shoulder',
      async () => {
        const { said, results } = await ask([
          ['find', { words: '로그인' }],
          ['find', { what: 'documents' }],
          ['find', { what: 'messages' }],
          ['find', { what: 'channels' }],
          ['read', { things: ['canvas', 'project', 'screen'] }],
          ['read', { things: ['장미 계획', card, hidden, '지은방'] }]
        ])
        assert.doesNotMatch(
          results
            .slice(0, 5)
            .map((r) => r.page ?? '')
            .join('\n'),
          /장미|몰래|지은방|지은 로그인/
        )
        assert.equal(results[5].status, 'refused')
        assert.doesNotMatch(results[5].page, /로그인|몰래|이야기/)
        assert.doesNotMatch(said, /몰래/)
      }
    )

    await t.test('what the person can open in another project is read when it is named', async () => {
      const got = await read('GD-1', '#장미밭', '정원')
      assert.match(got.page, /=== GD-1 장미 로그인 ===\nState: /)
      assert.match(got.page, /=== #장미밭 ===\n.*장미 로그인 이야기/)
      assert.match(got.page, /=== 정원 ===\nIt is another project/)
    })

    await t.test('an issue, a document, a channel and a file in one call', async () => {
      const long = Array.from({ length: 4000 }, (_, i) => `- ${i}번째 긴 항목 내용입니다`).join('\n')
      const doc = await api(project + '/documents', 'POST', { title: '출시 계획' })
      await db.rows(
        sql`UPDATE project_documents SET snapshot_b64=NULL,plain_text=${long + '\npassword: Fable!98'} WHERE card_id=${doc.id}`
      )
      const channel = await api(base + '/channels', 'POST', { name: '기획', projectId: p })
      await api(base + '/channels/' + channel.id + '/messages', 'POST', { contentMd: '내일 봐요' })
      await writeFile(join(folder, 'notes.txt'), '폴더의 메모')
      const got = await read(social.issueKey, '출시 계획', '#기획', 'notes.txt', '없는것')
      assert.equal(got.status, 'result')
      const heads = [...got.page.matchAll(/^=== (.*) ===$/gm)].map((m) => m[1])
      assert.deepEqual(heads, [
        social.issueKey + ' 소셜로그인 화면',
        '출시 계획',
        '#기획',
        'notes.txt',
        '없는것'
      ])
      assert.match(got.page, /State: .* · Priority: high · Due: /)
      assert.match(got.page, /Who: 아이보\n/)
      assert.match(
        got.page,
        /카카오로 들어오는 화면\n\nComments, oldest first:\n아이보 .*: 지문 인식도 넣기/
      )
      assert.match(got.page, /아이보|the user/)
      assert.match(got.page, /: 내일 봐요/)
      assert.match(got.page, /폴더의 메모/)
      assert.match(got.page, /nothing called that/)
      assert.ok(got.page.length < 60000)
      // The long document is cut and says how to go on. The rest is all there.
      const from = /Cut here: \d+ characters in all\. Read this one alone with from "(\d+)"/.exec(
        got.page
      )![1]
      const next = (await ask([['read', { things: ['출시 계획'], from }]])).first.page
      assert.match(next, /3999번째/)
      assert.doesNotMatch(next, /Fable!98/)
      assert.equal((await find({ words: 'Fable!98' })).page, undefined)
      assert.equal(
        (await ask([['read', { things: ['출시 계획', '#기획'], from: '3' }]])).first.status,
        'refused'
      )
    })

    await t.test('several of the same name, and names that are only close', async () => {
      await issue('두 번')
      await api(project + '/documents', 'POST', { title: '회의록' })
      await api(project + '/documents', 'POST', { title: '회의록' })
      const same = await read('회의록')
      assert.equal(same.status, 'refused')
      assert.match(same.page, /Several are called that: document “회의록” \([\w-]+\), document “회의록”/)
      assert.match((await read('의')).page, /nothing called that/)
    })

    await t.test('the latest comments, and how many are older', async () => {
      const busy = await issue('말 많은 일')
      for (let i = 0; i < 22; i++)
        await api(base + '/issues/' + busy.id + '/comments', 'POST', { bodyMd: `댓글 ${i}번` })
      const got = await read(busy.issueKey)
      assert.match(got.page, /\(2 older comments are not shown\.\)/)
      assert.match(got.page, /댓글 21번$/)
      assert.doesNotMatch(got.page, /댓글 1번\n/)
    })

    await t.test('an issue out of a private room shows its words only after a yes', async () => {
      const closed = await api(base + '/channels', 'POST', {
        name: '비밀방',
        kind: 'private',
        projectId: p
      })
      const path = base + '/channels/' + closed.id + '/messages'
      const sent = await api(path, 'POST', { contentMd: '숨은 이야기' })
      const made = await api(path + '/' + sent.id + '/promote', 'POST', {})
      await api(base + '/issues/' + made.id + '/comments', 'POST', { bodyMd: '숨은 댓글' })
      // Its words do not find it, only its title does.
      assert.equal((await find({ words: '숨은' })).page, undefined)
      const no = (await ask([['read', { things: [made.issueKey] }]], {}, 'skip')).first
      assert.match(no.page, /does not want/)
      assert.doesNotMatch(no.page, /숨은/)
      const before = asked
      const yes = (await ask([['read', { things: [made.issueKey] }]], {}, 'once')).first
      assert.equal(asked, before + 1)
      assert.match(yes.page, /숨은 댓글/)
      await db.rows(
        sql`DELETE FROM channel_members WHERE channel_id=${closed.id} AND user_id=${owner.userId}`
      )
      const gone = (await ask([['read', { things: [made.issueKey] }]])).first
      assert.doesNotMatch(gone.page, /숨은|비밀방/)
    })

    await t.test('the parts of an issue, a view of older messages and a private channel', async () => {
      const whole = await issue('큰 일')
      const part = await issue('작은 일', { parentId: whole.id })
      assert.match(
        (await read(whole.issueKey)).page,
        new RegExp(`Sub-issues: ${part.issueKey} 작은 일 \\(`)
      )
      assert.match((await read(part.issueKey)).page, new RegExp(`Part of: ${whole.issueKey} 큰 일`))
      const talk = await api(base + '/channels', 'POST', { name: '수다', projectId: p })
      const start = Date.now() - 100000
      for (let i = 0; i < 45; i++) {
        const id = randomUUID()
        await db.rows(sql`INSERT INTO messages(id,channel_id,author_id,author_type,client_msg_id,content_md,created_at)
          VALUES(${id},${talk.id},${mate},'user',${id},${'말 ' + i + '번'},${new Date(start + i * 1000).toISOString()})`)
      }
      const latest = (await read('#수다')).page
      assert.match(latest, /말 44번$/)
      assert.doesNotMatch(latest, /말 4번/)
      const from = /with from "([\w-]+)"/.exec(latest)![1]
      const older = (await ask([['read', { things: ['#수다'], from }]])).first.page
      assert.deepEqual(
        [...older.matchAll(/말 (\d+)번/g)].map((m) => Number(m[1])),
        [0, 1, 2, 3, 4]
      )
      const mine = await api(base + '/channels', 'POST', { name: '내방', kind: 'private', projectId: p })
      await api(base + '/channels/' + mine.id + '/messages', 'POST', { contentMd: '내방의 약속' })
      const general = await find({ words: '약속' })
      assert.equal(general.page, undefined)
      const named = (await ask([['find', { words: '약속', channel: '내방' }]], {}, 'skip')).first
      assert.equal(named.status, 'refused')
      const opened = (await ask([['find', { words: '약속', channel: '내방' }]], {}, 'once')).first
      assert.match(opened.page, /^message #내방 · the user .*내방의 약속/)
    })

    await t.test('the canvas, the project and what is on the screen', async () => {
      const got = (
        await ask([['read', { things: ['canvas', 'project', 'screen'] }]], {
          subject: { kind: 'issue', id: social.id }
        })
      ).first.page
      assert.match(got, /=== canvas ===\n[\w-]+ · document · /)
      assert.match(got, /Members: .*지은/)
      assert.match(got, new RegExp('Looking at: issue ' + social.issueKey + ' 소셜로그인 화면'))
    })

    await t.test('a copy in the folder, which goes back unless somebody worked on it', async () => {
      const form = new FormData()
      form.set('file', new File(['원본'], '원본.txt'))
      const res = await fetch(origin + project + '/files', {
        method: 'POST',
        headers: { cookie: owner.cookie, origin },
        body: form
      })
      assert.equal(res.status, 200)
      await issue('파일 있는 일', { attachmentIds: [(await res.json()).id] })
      const saved = () => readFile(join(folder, 'copy.txt'), 'utf8').catch(() => undefined)
      const takeBack = (id: string, status = 204) =>
        api(base + '/assistant/undo/' + id, 'POST', {}, status)
      const save: [string, unknown] = ['save_file', { file: '원본.txt', to: 'copy.txt' }]
      const first = await ask([save])
      assert.equal(first.first.status, 'result', first.said)
      assert.equal(await saved(), '원본')
      await takeBack(first.undo)
      assert.equal(await saved(), undefined)
      const second = await ask([save])
      await writeFile(join(folder, 'copy.txt'), '고친 것')
      await takeBack(second.undo, 409)
      assert.equal(await saved(), '고친 것')
      assert.match((await ask([save])).first.message, /already/)
    })
  }
)
