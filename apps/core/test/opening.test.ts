import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { sql } from '../db/connect.ts'
import { assistant } from '../src/assistant/index.ts'
import { places } from '../src/assistant/tools/show.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installRelay } from '../src/relay/server.ts'
import { installWork } from '../src/work/index.ts'
import { asking, type Frame } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

test(
  'Aibo puts things in front of the person',
  { skip: process.platform === 'win32', timeout: 90000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'aibo-open-'))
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
      async (ctx) => assistant(await installRelay(ctx))(ctx)
    ])
    const { owner, project, base, p, db, origin } = place
    const { api } = owner
    const ask = asking(place)
    const upload = async (path: string, name: string) => {
      const form = new FormData()
      form.set('file', new File(['본문'], name))
      const res = await fetch(origin + path, {
        method: 'POST',
        headers: { cookie: owner.cookie, origin },
        body: form
      })
      assert.equal(res.status, 200)
      return res.json()
    }
    /** What the app was told to show by one call to open. */
    async function open(args: object) {
      const { frames, said } = await ask([['open', args]])
      const shown = frames.filter((f: Frame & { link?: any }) => f.type === 'show' || f.type === 'tab')
      return {
        answer: said[0],
        shown: shown as (Frame & { link?: any; session?: true; startShell?: true })[]
      }
    }
    async function shows(args: object) {
      const { answer, shown } = await open(args)
      assert.equal(answer.status, 'displayed', JSON.stringify(answer))
      assert.equal(answer.message, 'It is in front of the user.')
      return shown
    }
    const link = async (thing: string) => (await shows({ thing }))[0].link

    const issue = await api(project + '/issues', 'POST', { title: '로그인 화면' })
    const room = await api(base + '/channels', 'POST', { name: '디자인', projectId: p })
    const message = await api(base + '/channels/' + room.id + '/messages', 'POST', {
      clientMsgId: randomUUID(),
      contentMd: '시안이에요'
    })
    const other = await api(base + '/projects', 'POST', { name: '정원', keyPrefix: 'GD' })
    const memo = await api(project + '/board', 'POST', {
      cardType: 'material',
      payload: { title: '작은 메모', text: '메모' }
    })
    const card = await upload(project + '/companion-files?requestId=' + randomUUID(), '사진첩.txt')
    const issued = await upload(project + '/files', '견적.txt')
    await db.rows(
      sql`UPDATE issue_details SET links_json=${JSON.stringify([{ id: issued.id, filename: '견적.txt' }])}
      WHERE issue_id=${issue.id}`
    )
    const loose = await upload(project + '/files', '떠도는.txt')
    const [{ folder }] = await db.rows<{ folder: string }>(
      sql`SELECT folder FROM project_areas WHERE project_id=${p} AND user_id=${owner.userId} AND id='main'`
    )
    await writeFile(join(folder, 'notes.md'), '# 노트')

    await t.test('every part of the app', async () => {
      for (const name of places.filter((name) => name !== 'terminal')) {
        const [frame] = await shows({ place: name })
        assert.equal(frame.type, 'show', name)
      }
      const seen = async (name: string) => (await shows({ place: name }))[0].link
      assert.deepEqual(await seen('canvas'), { kind: 'board', projectId: p, label: '프로젝트 홈' })
      assert.equal((await seen('studio')).section, 'studio')
      assert.equal((await seen('voice_settings')).page, 'voice')
      assert.equal((await seen('character_settings')).page, 'appearance')
      assert.equal((await seen('agent_settings')).page, 'agents')
      assert.equal((await seen('settings')).page, 'brain')
    })

    await t.test('the terminal, which gets a shell when there is none yet', async () => {
      const [first] = await shows({ place: 'terminal' })
      assert.equal(first.type, 'tab')
      assert.equal(first.startShell, true)
      const [again] = await shows({ place: 'terminal' })
      assert.equal(again.tabId, first.tabId)
      assert.equal(again.startShell, undefined)
      // The tab can be named by its id as well.
      const [named] = await shows({ thing: first.tabId })
      assert.equal(named.tabId, first.tabId)
    })

    await t.test('every kind of thing, by the name or id the person knows', async () => {
      assert.equal((await link(issue.issueKey)).id, issue.id)
      assert.deepEqual(await link('#디자인'), { kind: 'channel', id: room.id, label: '#디자인' })
      assert.deepEqual(await link(message.id), { kind: 'thread', id: message.id, label: '#디자인' })
      assert.equal((await link('정원')).projectId, other.id)
      assert.equal((await link(other.id)).projectId, other.id)
      assert.equal((await link('작은 메모')).id, memo.id)
      assert.equal((await link('사진첩.txt')).id, card.id)
      assert.deepEqual(await link('견적.txt'), { kind: 'issue', id: issue.id, label: issue.issueKey })
      await api(project + '/documents', 'POST', { title: '출시 계획' })
      const document = await link('출시 계획')
      assert.deepEqual([document.kind, document.label], ['document', '출시 계획'])
      const [file] = await shows({ thing: 'notes.md' })
      assert.equal(file.type, 'tab')
      const { tabs } = await api(project + '/tabs')
      assert.equal(tabs.find((tab: any) => tab.id === file.tabId).kind, 'file')
      const nowhere = await open({ thing: loose.id })
      assert.equal(nowhere.answer.status, 'refused')
      assert.match(nowhere.answer.message, /not on the canvas/)
    })

    await t.test('a view, a work area and a session', async () => {
      const view = randomUUID()
      await db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,width,height,created_by)
      VALUES(${view},${p},'artifact',${JSON.stringify({ artifactType: 'view', title: '일정표', html: '<p/>' })},
      0,0,400,300,${owner.userId})`)
      assert.deepEqual(await link('일정표'), { kind: 'board', projectId: p, id: view, label: '일정표' })
      const area = await api(project + '/areas', 'POST', { name: '실험실' })
      assert.equal((await link('실험실')).areaId, area.id)
      const none = await open({ thing: randomUUID() })
      assert.equal(none.answer.status, 'refused')
    })

    await t.test('a web address, typed with or without its scheme', async () => {
      for (const thing of ['https://example.com/a', 'example.org', 'localhost:5173']) {
        const [quiet, shown] = await shows({ thing })
        assert.equal(quiet.quiet, true, thing)
        assert.equal(shown.tabId, quiet.tabId)
        assert.match(quiet.url!, /^https?:\/\//)
      }
      const { answer, shown } = await open({ thing: 'file:///etc/passwd' })
      assert.equal(answer.status, 'refused')
      assert.deepEqual(shown, [])
    })

    await t.test('says what there is when several fit, none does, or the call is unclear', async () => {
      await api(base + '/channels', 'POST', { name: '정원', projectId: p })
      const several = await open({ thing: '정원' })
      assert.equal(several.answer.status, 'refused')
      assert.match(
        several.answer.message,
        /channel “#정원”.*project “정원”|project “정원”.*channel “#정원”/
      )
      assert.deepEqual(several.shown, [])
      const none = await open({ thing: '없는 것' })
      assert.equal(none.answer.status, 'refused')
      assert.match(none.answer.message, /find looks through/)
      for (const args of [{}, { thing: 'a', place: 'canvas' }]) {
        assert.match((await open(args)).answer.message, /exactly one/)
      }
    })

    await t.test('keeps a private room of other people out of sight', async () => {
      const mate = randomUUID()
      await db.rows(
        sql`INSERT INTO users(id,email,name,password_hash) VALUES(${mate},'mate@example.invalid','지은','!')`
      )
      const closed = randomUUID()
      await db.rows(sql`INSERT INTO channels(id,workspace_id,project_id,name,kind,topic,created_by,is_solo)
      VALUES(${closed},${place.w},${p},'연봉','private','',${mate},0)`)
      for (const thing of ['#연봉', '연봉', closed]) {
        const { answer, shown } = await open({ thing })
        assert.equal(answer.status, 'refused', thing)
        assert.doesNotMatch(answer.message.replace(thing, ''), /연봉/)
        assert.deepEqual(shown, [])
      }
    })
  }
)
