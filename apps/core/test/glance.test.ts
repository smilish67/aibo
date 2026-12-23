import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { sql } from '../db/connect.ts'
import { glance } from '../src/assistant/glance.ts'
import type { Actor } from '../src/contract.ts'
import { fixture } from './fixture.ts'

const noon = (day: string) => day + 'T12:00:00.000Z'

async function project(t: TestContext) {
  const made = await fixture(t, [])
  const { db, w, u, p, actor } = made
  async function member(name: string) {
    const id = randomUUID()
    await db.rows(
      sql`INSERT INTO users(id,email,name,password_hash) VALUES(${id},${id + '@example.invalid'},${name},'!')`
    )
    await db.rows(
      sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${id},'member')`
    )
    return {
      ...actor,
      user: { ...actor.user, id, name },
      deviceId: randomUUID(),
      role: 'member'
    } as Actor
  }
  const states = new Map<string, string>()
  async function state(name: string, group: string, position: number) {
    const id = randomUUID()
    states.set(name, id)
    await db.rows(sql`INSERT INTO issue_states(id,project_id,name,state_group,color,position)
      VALUES(${id},${p},${name},${group},'#fff',${position})`)
  }
  let sequence = 0
  async function issue(
    title: string,
    of: { state?: string; priority?: string; due?: string; cycle?: string; assignee?: string } = {}
  ) {
    const id = randomUUID()
    sequence++
    await db.rows(sql`INSERT INTO issues(id,project_id,sequence_id,issue_key,title,state_id,priority,
      reporter_id,due_date,cycle_id) VALUES(${id},${p},${sequence},${'DR-' + sequence},${title},
      ${states.get(of.state ?? 'Waiting')!},${of.priority ?? 'none'},${u},${of.due ?? null},${of.cycle ?? null})`)
    if (of.assignee)
      await db.rows(
        sql`INSERT INTO issue_assignees(issue_id,user_id,position) VALUES(${id},${of.assignee},0)`
      )
    return id
  }
  async function card(payload: object, of: { type?: string; owner?: string; personal?: boolean } = {}) {
    const id = randomUUID()
    await db.rows(sql`INSERT INTO board_cards(id,project_id,card_type,payload_json,x,y,created_by,personal)
      VALUES(${id},${p},${of.type ?? 'artifact'},${JSON.stringify(payload)},0,0,${of.owner ?? u},
      ${of.personal ? 1 : 0})`)
    return id
  }
  async function document(title: string, day: string, of: { owner?: string; personal?: boolean } = {}) {
    const id = await card({ title }, { type: 'material', ...of })
    await db.rows(sql`INSERT INTO project_documents(card_id,title,default_mode,updated_at)
      VALUES(${id},${title},'page',${noon(day)})`)
    return id
  }
  async function channel(name: string, of: { kind?: string; members?: string[]; unread?: number } = {}) {
    const id = randomUUID()
    await db.rows(sql`INSERT INTO channels(id,workspace_id,project_id,name,kind,created_by)
      VALUES(${id},${w},${p},${name},${of.kind ?? 'public'},${u})`)
    for (const user of of.members ?? [])
      await db.rows(sql`INSERT INTO channel_members(channel_id,user_id) VALUES(${id},${user})`)
    if (of.unread)
      await db.rows(
        sql`INSERT INTO read_cursors(user_id,channel_id,unread_count) VALUES(${u},${id},${of.unread})`
      )
    return id
  }
  const see = async (a: Actor = actor) => [...(await glance(made.ctx, a, p)).values()]
  return { ...made, member, state, issue, card, document, channel, see }
}

test('the lines of a project say what is in it, and nothing else', async (t) => {
  const made = await project(t)
  const { db, ctx, actor, p, u, see } = made
  await db.rows(sql`UPDATE projects SET description=${'A game\nabout a   dragon.'} WHERE id=${p}`)
  const hana = await made.member('Hana')
  await made.state('Doing', 'started', 1)
  await made.state('Waiting', 'unstarted', 0)
  await made.state('Finished', 'completed', 2)
  const sprint = randomUUID()
  await db.rows(sql`INSERT INTO cycles(id,project_id,name,start_date,end_date,status)
    VALUES(${sprint},${p},'Sprint 3','2026-01-01','2099-12-31','planned'),
    (${randomUUID()},${p},'Sprint 1','2000-01-01','2000-01-14','planned')`)
  await db.rows(sql`INSERT INTO modules(id,project_id,name) VALUES(${randomUUID()},${p},'Accounts')`)
  await db.rows(sql`INSERT INTO labels(id,project_id,name,color) VALUES(${randomUUID()},${p},'login','#fff'),
    (${randomUUID()},${p},'design','#fff')`)
  const login = await made.issue('Login screen', {
    state: 'Doing',
    priority: 'high',
    due: '2099-12-30',
    assignee: hana.user.id,
    cycle: sprint
  })
  const reset = await made.issue('Password reset', { due: '2000-01-02' })
  await made.issue('Old work', { state: 'Finished', cycle: sprint })
  const plan = await made.document('Launch plan', '2026-12-22')
  const view = await made.card({ artifactType: 'view', title: 'Timeline' })
  await made.card({ title: 'a picture', mimeType: 'image/png' }, { type: 'material' })
  const design = await made.channel('design', { unread: 2 })
  const secret = await made.channel('hiring', { kind: 'private', members: [u] })

  const lines = await glance(ctx, actor, p)
  assert.deepEqual(
    [...lines],
    [
      ['about', 'About: issue keys start with DR- · A game about a dragon.'],
      ['people', 'People: Hana, Owner (the user)'],
      ['states', 'States, in order: Waiting, Doing, Finished'],
      ['issues', 'Open issues, most pressing first (2):'],
      ['issue:' + reset, 'DR-2 Password reset · Waiting · overdue since 2000-01-02 · nobody'],
      ['issue:' + login, 'DR-1 Login screen · Doing · due 2099-12-30 · high · Hana'],
      ['document:' + plan, 'document “Launch plan” · changed 2026-12-22'],
      ['views', `Views: “Timeline” (${view})`],
      ['channel:' + design, 'channel #design · 2 unread'],
      ['channel:' + secret, 'channel #hiring · private'],
      ['cycles', 'Cycles: “Sprint 3” (2026-01-01 to 2099-12-31, 1 of 2 issues open)'],
      ['modules', 'Modules: Accounts'],
      ['labels', 'Labels: design, login'],
      ['canvas', 'Canvas: 1 card besides documents and views']
    ]
  )

  // Asked again nothing is different, and one changed issue changes one line.
  assert.deepEqual(await glance(ctx, actor, p), lines)
  await db.rows(sql`UPDATE issues SET priority='urgent' WHERE id=${reset}`)
  const after = await glance(ctx, actor, p)
  assert.deepEqual(
    [...after].filter(([key, line]) => lines.get(key) !== line),
    [['issue:' + reset, 'DR-2 Password reset · Waiting · overdue since 2000-01-02 · urgent · nobody']]
  )
  assert.equal(after.size, lines.size)
  // A view that was only touched is where it was.
  await db.rows(sql`UPDATE board_cards SET updated_at=${noon('2027-01-01')} WHERE id=${view}`)
  assert.deepEqual(await glance(ctx, actor, p), after)

  // Hana is in no private room and sees nothing of it.
  const theirs = await see(hana)
  assert.ok(theirs.includes('People: Hana (the user), Owner'))
  assert.ok(theirs.includes('channel #design'))
  assert.ok(!theirs.join('\n').includes('hiring'))
})

test('an empty project, and one that is not for this person', async (t) => {
  const made = await project(t)
  const { actor, see, db, p } = made
  assert.deepEqual(await see(), ['About: issue keys start with DR-', 'People: Owner (the user)'])
  const stranger = { ...actor, user: { ...actor.user, id: randomUUID() } }
  assert.deepEqual(await see(stranger), [])
  assert.deepEqual(await see({ ...actor, workspaceId: randomUUID() }), [])
  await db.rows(sql`UPDATE projects SET archived_at=${noon('2026-01-01')} WHERE id=${p}`)
  assert.deepEqual(await see(), [])
})

test('what belongs to somebody else or was put away is not there', async (t) => {
  const made = await project(t)
  const { db, see } = made
  const hana = await made.member('Hana')
  await made.state('Waiting', 'unstarted', 0)
  const archived = await made.issue('Put away')
  await db.rows(
    sql`INSERT INTO issue_details(issue_id,archived_at) VALUES(${archived},${noon('2026-01-01')})`
  )
  await made.document('Diary of Hana', '2026-12-22', { owner: hana.user.id, personal: true })
  await made.card({ artifactType: 'view', title: 'Hana view' }, { owner: hana.user.id, personal: true })
  await made.card({ title: 'note' }, { type: 'material', owner: hana.user.id, personal: true })
  const gone = await made.document('Thrown away', '2026-12-22')
  await db.rows(sql`UPDATE board_cards SET removed_at=${noon('2026-12-23')} WHERE id=${gone}`)
  const mine = (await see()).join('\n')
  assert.doesNotMatch(mine, /Put away|Diary|Hana view|Thrown away|Canvas|Open issues/)
  const theirs = (await see(hana)).join('\n')
  assert.match(theirs, /Diary of Hana/)
  assert.match(theirs, /Hana view/)
})

test('much and long text is cut short, and secrets are covered', async (t) => {
  const made = await project(t)
  const { db, p, see } = made
  const token = 'ghp_' + 'a1B2c3D4e5'.repeat(4)
  await db.rows(sql`UPDATE projects SET description=${'x'.repeat(5000)} WHERE id=${p}`)
  await made.state('Waiting', 'unstarted', 0)
  await made.issue(`Rotate ${token} ${'long '.repeat(100)}`)
  for (let i = 0; i < 29; i++) await made.issue('Same name')
  for (let i = 0; i < 15; i++) await made.document('Notes\n' + token, '2026-12-22')
  for (let i = 0; i < 14; i++) await made.channel('room-' + String(i).padStart(2, '0'))
  const busy = await made.channel('zz-busy', { unread: 1 })
  for (let i = 0; i < 25; i++)
    await db.rows(
      sql`INSERT INTO labels(id,project_id,name,color) VALUES(${randomUUID()},${p},${'l' + (i + 10)},'#fff')`
    )
  const lines = await glance(made.ctx, made.actor, p)
  const all = [...lines.values()]
  assert.ok(!all.join('\n').includes(token))
  assert.ok(all.every((line) => !line.includes('\n')))
  assert.equal(lines.get('about')!.length, 'About: issue keys start with DR- · '.length + 300)
  assert.equal(lines.get('issues'), 'Open issues, most pressing first (30):')
  assert.equal(all.filter((line) => /^DR-\d+ /.test(line)).length, 25)
  assert.ok(all.filter((line) => /^DR-\d+ /.test(line)).every((line) => line.length < 180))
  assert.equal(lines.get('issues:more'), '5 more, look with find')
  assert.equal([...lines.keys()].filter((key) => /^document:(?!more)/.test(key)).length, 12)
  assert.equal(lines.get('documents:more'), '3 more documents, look with find')
  assert.equal(lines.get('channel:' + busy), 'channel #zz-busy · 1 unread')
  assert.equal(lines.get('channels:more'), '3 more channels, look with find')
  assert.match(lines.get('labels')!, /l29, 5 more$/)
  assert.ok((await see()).length)
})
