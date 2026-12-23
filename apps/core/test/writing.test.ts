import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as Y from 'yjs'
import { sql } from '../db/connect.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { writeIssues } from '../src/assistant/issue-tools.ts'
import { installCharacters } from '../src/characters/index.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { asking } from './asking.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

test('Aibo writes issues and documents', { skip: process.platform === 'win32' }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aibo-writing-'))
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
  const { owner, project, base, p, w, ctx, db, origin } = place
  const { api } = owner
  const actor: Actor = {
    user: (await api('/api/auth/me')).user,
    role: 'owner',
    deviceId: owner.deviceId,
    workspaceId: w
  }
  const ask = asking(place)
  const tell = async (...steps: [string, unknown][]) => {
    const { said, frames } = await ask(steps)
    return { said, undo: frames.findLast((f) => f.type === 'undo') }
  }
  const issues = (...wishes: object[]) => tell(['write_issues', { issues: wishes }])
  const page = async (...wishes: object[]) => {
    const { said, undo } = await issues(...wishes)
    return { lines: said[0].page.split('\n') as string[], status: said[0].status as string, undo }
  }
  const back = async (frame: { id?: string } | undefined, status = 204) => {
    const res = await fetch(origin + base + '/assistant/undo/' + frame!.id, {
      method: 'POST',
      headers: { cookie: owner.cookie, origin, 'content-type': 'application/json' },
      body: '{}'
    })
    assert.equal(res.status, status, await res.text())
  }
  type Row = { id: string; issueKey: string; title: string; descriptionMd: string; parentId: string }
  const all = () => api(project + '/issues') as Promise<Row[]>
  const get = async (key: string) => (await all()).find((i) => i.issueKey === key)!
  const names = async (what: string) =>
    ((await api(project + '/' + what)) as { name: string }[]).map((x) => x.name).sort()

  await t.test('a parent with three parts, new labels and a cycle, all gone with one undo', async () => {
    const part = (title: string) => ({ title, parent: '#1', labels: ['login'], assignees: ['me'] })
    const { lines, undo } = await page(
      { title: 'Release', labels: ['login', 'design'], cycle: 'Sprint 1' },
      { ...part('Screen'), cycle: 'Sprint 1' },
      part('Reset'),
      part('Social')
    )
    assert.match(lines[0], /^DR-1 Release · .* · nobody \(new\)$/)
    assert.match(lines[1], /^DR-2 Screen · .* · 아이보 · part of DR-1 \(new\)$/)
    assert.equal((await all()).length, 4)
    assert.deepEqual(await names('labels'), ['design', 'login'])
    assert.deepEqual(await names('cycles'), ['Sprint 1'])
    assert.equal(undo!.title, undefined)
    await back(undo)
    assert.deepEqual([await all(), await names('labels'), await names('cycles')], [[], [], []])
  })

  await t.test('two ticks, a state, a label off and a comment in one wish', async () => {
    await page({
      title: 'Check',
      description: '- [ ] write the test\n- [ ] run the test\n- [ ] ship',
      labels: ['urgent-ish', '-later']
    })
    const { issueKey, id } = (await all()).find((i) => i.title === 'Check')!
    assert.deepEqual(await names('labels'), ['urgent-ish'])
    const bad = await page({
      key: issueKey,
      state: 'completed',
      changes: [
        { old: '- [ ] write the test', new: '- [x] write the test' },
        { old: '- [ ] run the tests', new: '- [x] run the tests' }
      ]
    })
    assert.equal(bad.status, 'refused')
    assert.match(bad.lines[0], /run the tests”\. The closest line is: “- \[ \] run the test”/)
    assert.equal(bad.undo, undefined)
    assert.equal((await get(issueKey)).descriptionMd.includes('[x]'), false)
    const twice = await page({ key: issueKey, changes: [{ old: 'the test', new: 'it' }] })
    assert.match(twice.lines[0], /stands there 2 times/)
    const over = await page({
      key: issueKey,
      changes: [
        { old: '- [ ] ship', new: '- [x] ship' },
        { old: 'ship', new: 'send' }
      ]
    })
    assert.match(over.lines[0], /overlap/)

    const { lines, undo } = await page({
      key: issueKey,
      state: 'completed',
      labels: ['-urgent-ish'],
      comment: 'Both pass.',
      changes: [
        { old: '- [ ] write the test', new: '- [x] write the test' },
        { old: '- [ ] run the test', new: '- [x] run the test' }
      ]
    })
    assert.match(lines[0], /^DR-\d+ Check · 완료 .*\(changed: state, description, labels, comment\)$/)
    assert.equal(
      (await get(issueKey)).descriptionMd,
      '- [x] write the test\n- [x] run the test\n- [ ] ship'
    )
    assert.equal((await api(base + '/issues/' + id + '/comments')).length, 1)
    assert.match((await page({ key: issueKey, state: 'completed' })).lines[0], /\(it was like that\)$/)
    await back(undo)
    assert.equal((await get(issueKey)).descriptionMd.includes('[x]'), false)
    assert.equal((await api(base + '/issues/' + id + '/comments')).length, 0)
  })

  await t.test('the bin, the archive, a label that starts with a minus', async () => {
    await api(project + '/labels', 'POST', { name: '-later', color: '#552299' })
    await page({ title: 'Old', labels: ['-later'] })
    const { issueKey, id } = (await all()).find((i) => i.title === 'Old')!
    assert.equal(((await api(base + '/issues/' + id)) as { labelIds: string[] }).labelIds.length, 1)
    await page({ key: issueKey, labels: ['--later'] })
    assert.deepEqual((await api(base + '/issues/' + id)).labelIds, [])

    const gone = await page({ key: issueKey, bin: true })
    assert.equal(gone.lines[0], issueKey + ' (in the bin)')
    assert.match(
      (await page({ key: issueKey, priority: 'high' })).lines[0],
      /in the bin\. Give bin false/
    )
    assert.equal((await page({ key: issueKey, bin: true })).lines[0], issueKey + ' (in the bin)')
    const out = await page({ key: issueKey, bin: false, priority: 'high' })
    assert.match(out.lines[0], /\(changed: out of the bin, priority\)$/)
    await back(out.undo)
    assert.equal(await get(issueKey), undefined)
    await back(gone.undo)
    assert.ok(await get(issueKey))

    assert.match((await page({ key: issueKey, archive: true })).lines[0], /Old \(changed: archived\)$/)
    assert.match((await page({ key: issueKey, title: 'New' })).lines[0], /It is archived/)
  })

  await t.test('one wish that fails leaves the others and nothing of its own', async () => {
    const { lines, status } = await page(
      { title: 'Good' },
      { title: 'Bad', labels: ['orphan'], cycle: 'Never', assignees: ['nobody at all'] },
      { title: 'Child of bad', parent: '#2' },
      { key: 'DR-999', state: 'completed' },
      { title: 'Forward', parent: '#9' },
      { title: 'Link', links: ['ftp://x.example'] },
      { key: 'DR-1', description: 'a', changes: [{ old: 'a', new: 'b' }] }
    )
    assert.equal(status, 'result')
    assert.match(lines[0], /Good .*\(new\)$/)
    assert.match(lines[1], /^“Bad”: refused, Members here: /)
    assert.match(lines[2], /did not come about/)
    assert.match(lines[3], /^DR-999: refused, There is no issue DR-999/)
    assert.match(lines[4], /parent has to come before/)
    assert.match(lines[5], /no web address/)
    assert.equal((await names('labels')).includes('orphan'), false)
    assert.equal((await names('cycles')).includes('Never'), false)
    assert.match((await page({ key: 'DR-999', priority: 'low' })).status, /refused/)
  })

  const room = async (name: string, kind: 'public' | 'private') => {
    const { id } = await api(base + '/channels', 'POST', { name, projectId: p, kind })
    const url = base + '/channels/' + id + '/messages'
    return (await api(url, 'POST', { contentMd: 'the salary talk of ' + name })).id as string
  }

  await t.test('an issue from a message, and no words of a private room in it', async () => {
    const open = await room('open', 'public')
    const closed = await room('closed', 'private')
    const made = await page({ title: 'From the open room', message: open })
    const key = made.lines[0].split(' ')[0]
    assert.equal((await get(key)).descriptionMd, 'the salary talk of open')
    assert.match((await page({ title: 'Again', message: open })).lines[0], /linked to an issue already/)
    const told = await page({ title: 'T', description: 'the salary talk', message: closed })
    assert.match(told.lines[0], /private room/)
    const quiet = await page({ title: 'Follow up', message: closed })
    assert.equal((await get(quiet.lines[0].split(' ')[0])).descriptionMd, '')
    await back(made.undo)
    assert.equal(await get(key), undefined)
    assert.match((await page({ title: 'Once more', message: open })).lines[0], /\(new\)$/)
  })

  await t.test('without the right nothing is written', async () => {
    const role = (value: string) =>
      db.rows(
        sql`UPDATE workspace_members SET role=${value} WHERE workspace_id=${w} AND user_id=${owner.userId}`
      )
    const before = (await all()).length
    await role('guest')
    await assert.rejects(
      writeIssues(ctx, { ...actor, role: 'guest' }, p, [{ title: 'No' }], { undoable: () => {} }),
      { code: 'forbidden' }
    )
    await role('owner')
    assert.equal((await all()).length, before)
  })

  const docs = project + '/documents'
  type Doc = { id: string; title: string; revision: number; snapshot: string; plainText: string }
  const doc = async (title: string) => {
    const found = (await api(docs)).find((d: { title: string }) => d.title === title)
    return (await api(docs + '/' + found.id)) as Doc
  }
  /** The person types at the end of one line. */
  async function type(title: string, line: string, more: string) {
    const before = await doc(title)
    const y = new Y.Doc()
    Y.applyUpdate(y, Buffer.from(before.snapshot, 'base64'))
    for (const block of y.getMap<Y.Map<unknown>>('blocks').values()) {
      const text = block.get('prop:text')
      if (text instanceof Y.Text && text.toString() === line) text.insert(line.length, more)
    }
    await api(docs + '/' + before.id, 'PUT', {
      revision: before.revision,
      snapshot: Buffer.from(Y.encodeStateAsUpdate(y)).toString('base64'),
      plainText: before.plainText.replace(line, line + more)
    })
  }
  const write = (title: string, text: string) => tell(['write_document', { title, text }])
  const change = async (document: string, args: object) => {
    const { said, undo } = await tell(['edit_document', { document, ...args }])
    return { ...(said[0] as { status: string; message: string }), undo }
  }

  await t.test('several changes and an addition, back with one undo, beside the person', async () => {
    const made = await write('Plan', '# plan\n\nalpha\n\nbravo\n\ncharlie\n\ndelta')
    assert.equal(made.said[0].status, 'result')
    assert.equal((await doc('Plan')).plainText, 'alpha\nbravo\ncharlie\ndelta')
    await type('Plan', 'delta', ' and more')
    const done = await change('plan', {
      changes: [
        { old: 'alpha', new: 'ALPHA' },
        { old: 'bravo', new: 'BRAVO' },
        { old: 'charlie', new: '' }
      ],
      add: '- [ ] next',
      title: 'Plan B'
    })
    assert.equal(done.status, 'result', done.message)
    assert.equal((await doc('Plan B')).plainText, 'ALPHA\nBRAVO\ndelta and more\nnext')
    await type('Plan B', 'ALPHA', ' (kept)')
    await back(done.undo)
    assert.equal((await doc('Plan')).plainText, 'alpha (kept)\nbravo\ncharlie\ndelta and more')
  })

  await t.test('a save that lands while Aibo is writing is kept as well', async () => {
    await write('Busy', 'mine\n\ntheirs')
    const guard = ctx.security.guard
    let typed = false
    ctx.security.guard = async (who, input) => {
      await guard(who, input)
      if (typed || input.action !== 'document.edit') return
      typed = true
      await type('Busy', 'theirs', ' too')
    }
    try {
      const done = await change('Busy', { changes: [{ old: 'mine', new: 'ours' }] })
      assert.equal(done.status, 'result', done.message)
    } finally {
      ctx.security.guard = guard
    }
    assert.equal(typed, true)
    assert.equal((await doc('Busy')).plainText, 'ours\ntheirs too')
  })

  await t.test('all changes or none, and the one that does not fit is named', async () => {
    await write('List', 'one apple\n\ntwo pears\n\ntwo plums')
    const before = await doc('List')
    const miss = await change('List', {
      changes: [
        { old: 'one apple', new: 'no apple' },
        { old: 'two pearl', new: 'x' }
      ]
    })
    assert.equal(miss.status, 'refused')
    assert.match(miss.message, /“two pearl”\. The closest line is: “two pears”/)
    assert.match((await change('List', { changes: [{ old: 'two', new: '2' }] })).message, /2 times/)
    assert.match((await change('List', {})).message, /Give changes, add, title or text/)
    assert.match(
      (await change('List', { text: 'x', changes: [{ old: 'one', new: '1' }] })).message,
      /not both/
    )
    assert.match((await change('Lost', { add: 'x' })).message, /There is no document “Lost”.*“List”/)
    assert.match((await change('List', { title: 'plan' })).message, /called “plan” already/)
    const secret = 'AWS_SECRET_ACCESS_K¦EY=wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY'
    assert.match((await change('List', { add: secret })).message, /secret/)
    assert.deepEqual(await doc('List'), before)
    const long = 'long line '.repeat(900).trim()
    assert.equal((await change('List', { add: long })).status, 'result')
    assert.equal((await doc('List')).plainText.endsWith(long), true)
  })

  await t.test('everything anew only over what was read as it is now', async () => {
    await write('Draft', 'first')
    assert.equal((await change('Draft', { text: 'second' })).status, 'result')
    assert.equal((await change('Draft', { text: '# Draft\n\nthird' })).status, 'result')
    assert.equal((await doc('Draft')).plainText, 'third')
    await type('Draft', 'third', ' by hand')
    const refused = await change('Draft', { text: 'fourth' })
    assert.match(refused.message, /Read the document first/)
    assert.equal((await doc('Draft')).plainText, 'third by hand')
  })

  await t.test('a second document of the same title is not made', async () => {
    const again = await write('draft', 'other')
    assert.equal(again.said[0].status, 'refused')
    assert.match(again.said[0].message, /edit_document/)
    await api(docs, 'POST', { title: 'Twin', initialText: 'a' })
    await api(docs, 'POST', { title: 'twin', initialText: 'b' })
    assert.match((await change('Twin', { add: 'x' })).message, /Several documents are called that/)
    const [{ id }] = (await api(docs)).filter((d: { title: string }) => d.title === 'Twin')
    const by = await change(id, { add: randomUUID() })
    assert.equal(by.status, 'result', by.message)
  })
})
