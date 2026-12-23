import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { asking, type Frame } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

test(
  'Aibo sets up what a project is made of',
  { skip: process.platform === 'win32', timeout: 90000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-setup-'))
    const restore = await fakeAgent(root)
    t.after(async () => {
      restore()
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    })
    const place = await live(t, [
      installWork,
      installCharacters,
      installDesk,
      installDesktop,
      installAssistant
    ])
    const { owner, project, base, p, db } = place
    const { api } = owner
    const ask = asking(place)
    async function setUp(...things: object[]) {
      const { frames, said } = await ask([['set_up', { things }]])
      const undo = frames.findLast((f: Frame) => f.type === 'undo')?.id
      const shown = frames.flatMap((f: Frame & { link?: any }) => (f.type === 'show' ? [f.link] : []))
      return { ...said[0], undo, shown, lines: String(said[0].page).split('\n') }
    }
    /** 409 when part of it could not go back. */
    const takeBack = (id: string, status = 204) =>
      api(base + '/assistant/undo/' + id, 'POST', {}, status)
    const rows = (table: string, project = p) =>
      db.rows<Record<string, any>>(
        sql`SELECT * FROM ${sql.identifier(table)} WHERE project_id=${project} ORDER BY name`
      )
    const names = async (table: string) => (await rows(table)).map((row) => row.name)
    const rooms = async () =>
      (await api(base + '/channels?projectId=' + p))
        .filter((room: { archivedAt: string | null }) => !room.archivedAt)
        .map((room: { name: string }) => room.name)
        .sort()

    await t.test('several things in one call, and one tap takes all of it back', async () => {
      await setUp({ kind: 'module', name: '계정' }, { kind: 'label', name: '낡음' })
      const issue = await api(project + '/issues', 'POST', { title: '로그인' })
      const [old] = await rows('labels')
      await db.rows(
        sql`INSERT INTO issue_labels(project_id,issue_id,label_id) VALUES(${p},${issue.id},${old.id})`
      )
      const before = [
        await names('cycles'),
        await names('modules'),
        await names('labels'),
        await rooms()
      ]

      const done = await setUp(
        { kind: 'cycle', name: '스프린트 4', start: '2027-01-04', end: '2027-01-15' },
        { kind: 'label', name: '버그', color: '#ff0000' },
        { kind: 'label', name: '디자인' },
        { kind: 'channel', name: '#출시', public: true },
        { kind: 'module', name: '계정', rename: '계정 관리' },
        { kind: 'label', name: '낡음', remove: true }
      )
      assert.equal(done.status, 'result')
      assert.deepEqual(done.lines, [
        'cycle “스프린트 4” made',
        'label “버그” made',
        'label “디자인” made',
        'channel #출시 made',
        'module “계정” renamed to “계정 관리”',
        'label “낡음” removed, 1 issue loses it'
      ])
      assert.deepEqual(await names('labels'), ['디자인', '버그'])
      assert.deepEqual(await names('modules'), ['계정 관리'])
      assert.deepEqual(
        done.shown.map((link: any) => [link.kind, link.label]),
        [['channel', '#출시']]
      )

      await takeBack(done.undo!)
      assert.deepEqual(
        [await names('cycles'), await names('modules'), await names('labels'), await rooms()],
        before
      )
      assert.equal(
        (await db.rows(sql`SELECT 1 AS x FROM issue_labels WHERE issue_id=${issue.id}`)).length,
        1
      )
    })

    await t.test('a new project is shown, and what follows goes into it', async () => {
      const done = await setUp(
        { kind: 'project', name: '정원', description: '꽃' },
        { kind: 'label', name: '물주기' },
        { kind: 'channel', name: '식물' }
      )
      assert.deepEqual(done.lines, ['project “정원” made', 'label “물주기” made', 'channel #식물 made'])
      const made = (await api(base + '/projects')).find((row: any) => row.name === '정원')
      assert.equal(made.description, '꽃')
      assert.deepEqual(
        (await rows('labels', made.id)).map((row) => row.name),
        ['물주기']
      )
      assert.deepEqual(
        done.shown.map((link: any) => [link.kind, link.projectId]),
        [['project', made.id]]
      )
      // Another one of the same name is not made.
      const again = await setUp({ kind: 'project', name: '정원' })
      assert.deepEqual([again.lines, again.undo], [['project “정원” is there already'], undefined])

      const changed = await setUp({ kind: 'project', name: '정원', rename: '뜰', description: '나무' })
      assert.deepEqual(changed.lines, ['project “정원” renamed to “뜰”'])
      await takeBack(changed.undo!)
      const back = (await api(base + '/projects')).find((row: any) => row.id === made.id)
      assert.deepEqual([back.name, back.description], ['정원', '꽃'])
    })

    await t.test('what cannot be done says why, and the rest is done', async () => {
      await setUp({ kind: 'channel', name: '회의' }, { kind: 'label', name: '급함' })
      const done = await setUp(
        { kind: 'label', name: '급함' },
        { kind: 'channel', name: '회의' },
        { kind: 'channel', name: '회의', public: true },
        { kind: 'module', name: '없음', rename: '있음' },
        { kind: 'channel', name: '없음', rename: '있음' },
        { kind: 'label', name: '급함', start: '2027-01-01' },
        { kind: 'project', name: '드래곤', remove: true },
        { kind: 'cycle', name: '거꾸로', start: '2027-02-02', end: '2027-01-01' },
        { kind: 'cycle', name: '없음', remove: true },
        { kind: 'label', name: 'sk-¦ant-api03-' + 'a1B2'.repeat(12) },
        { kind: 'label', name: '남음' }
      )
      assert.equal(done.status, 'result')
      assert.deepEqual(done.lines.slice(0, 2), [
        'label “급함” is there already',
        'channel #회의 is there already'
      ])
      assert.match(done.lines[2], /already as a private channel/)
      assert.match(done.lines[3], /refused: There is no such module\. There are: 계정/)
      assert.match(done.lines[4], /refused: There is no such channel\. There are: .*회의/)
      assert.match(done.lines[5], /start does not fit a label\. It takes name, rename, color, remove/)
      assert.match(done.lines[6], /themself, in the app/)
      assert.match(done.lines[7], /end before it starts/)
      assert.match(done.lines[8], /refused: There are: none/)
      assert.match(done.lines[9], /secret/)
      assert.equal(done.lines[10], 'label “남음” made')
      assert.doesNotMatch(done.page, /a1B2a1B2/)
      const nothing = await setUp({ kind: 'project', name: 'x', public: true })
      assert.equal(nothing.status, 'refused')
    })

    await t.test('several of one name are told apart', async () => {
      const at = new Date().toISOString()
      for (const [start] of [['2027-03-01'], ['2027-04-01']])
        await db.rows(
          sql`INSERT INTO cycles(id,project_id,name,start_date,end_date,status)
          VALUES(${randomUUID()},${p},'같은 이름',${start},NULL,'planned')`
        )
      const cycles = await setUp({ kind: 'cycle', name: '같은 이름', remove: true })
      assert.match(cycles.lines[0], /2027-03-01 to no end/)
      assert.match(cycles.lines[0], /2027-04-01 to no end/)
      await api(base + '/channels', 'POST', { name: '쌍', projectId: p, kind: 'public' })
      await api(base + '/channels', 'POST', { name: '쌍', projectId: p, kind: 'private' })
      const channels = await setUp({ kind: 'channel', name: '쌍', rename: '홀' })
      assert.match(channels.lines[0], /#쌍 \(p[a-z]+\), #쌍 \(p[a-z]+\)/, at)
    })

    await t.test('a work area is made once, and goes again while nobody used it', async () => {
      const done = await setUp({ kind: 'area', name: '실험' })
      assert.deepEqual(done.lines, ['work area “실험” made'])
      const [area] = (await rows('project_areas')).filter((row) => row.name === '실험')
      assert.equal(
        (await setUp({ kind: 'area', name: '실험' })).lines[0],
        'work area “실험” is there already'
      )
      assert.match(
        (await setUp({ kind: 'area', name: '실험', rename: '시험' })).lines[0],
        /cannot be renamed/
      )
      await takeBack(done.undo!)
      assert.ok(!(await names('project_areas')).includes('실험'))
      await assert.rejects(readdir(area.folder), { code: 'ENOENT' })

      const used = await setUp({ kind: 'area', name: '작업' })
      const [kept] = (await rows('project_areas')).filter((row) => row.name === '작업')
      await writeFile(join(kept.folder, 'work.txt'), '내 것')
      await takeBack(used.undo!, 409)
      assert.ok((await names('project_areas')).includes('작업'))
    })

    await t.test('taking back leaves what somebody has used since', async () => {
      const done = await setUp({ kind: 'channel', name: '잡담' }, { kind: 'label', name: '쓰는 중' })
      const room = (await api(base + '/channels?projectId=' + p)).find((r: any) => r.name === '잡담')
      await api(base + '/channels/' + room.id + '/messages', 'POST', {
        clientMsgId: randomUUID(),
        contentMd: '안녕'
      })
      await takeBack(done.undo!, 409)
      assert.ok((await rooms()).includes('잡담'))
      // What can go back does.
      assert.ok(!(await names('labels')).includes('쓰는 중'))
    })

    await t.test('taking back keeps a label an issue has got, and a name somebody changed', async () => {
      const made = await setUp({ kind: 'label', name: '검토' }, { kind: 'cycle', name: '봄' })
      const issue = await api(project + '/issues', 'POST', { title: '확인' })
      const [label] = (await rows('labels')).filter((row) => row.name === '검토')
      await db.rows(
        sql`INSERT INTO issue_labels(project_id,issue_id,label_id) VALUES(${p},${issue.id},${label.id})`
      )
      const renamed = await setUp({ kind: 'cycle', name: '봄', rename: '초봄' })
      await db.rows(sql`UPDATE cycles SET name='꽃샘' WHERE project_id=${p} AND name='초봄'`)
      await takeBack(renamed.undo!, 409)
      await takeBack(made.undo!, 409)
      assert.ok((await names('labels')).includes('검토'))
      assert.ok((await names('cycles')).includes('꽃샘'))
    })

    await t.test('without an open project only projects and channels everywhere', async () => {
      const answer = await api(base + '/instructions', 'POST', {
        id: randomUUID(),
        prompt: JSON.stringify([
          [
            'set_up',
            {
              things: [
                { kind: 'label', name: '떠돌이' },
                { kind: 'channel', name: '안쪽' },
                { kind: 'channel', name: '모두', everywhere: true }
              ]
            }
          ]
        ])
      })
      const said = JSON.parse(answer.text.split('\n').find((row: string) => row.startsWith('{')))
      const lines = said.page.split('\n')
      assert.match(lines[0], /Open or create a project first/)
      assert.match(lines[1], /Open or create a project first/)
      assert.equal(lines[2], 'channel #모두 made')
    })

    await t.test('somebody who may only look changes nothing', async () => {
      await db.rows(sql`UPDATE workspace_members SET role='guest' WHERE user_id=${owner.userId}`)
      const { said } = await ask([
        [
          'set_up',
          {
            things: [
              { kind: 'label', name: '손님' },
              { kind: 'channel', name: '손님' }
            ]
          }
        ]
      ]).catch(() => ({ said: [] as any[] }))
      await db.rows(sql`UPDATE workspace_members SET role='owner' WHERE user_id=${owner.userId}`)
      if (said[0]) assert.equal(said[0].status, 'refused')
      assert.ok(!(await names('labels')).includes('손님'))
      assert.ok(!(await rooms()).includes('손님'))
    })
  }
)
