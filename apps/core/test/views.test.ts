import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import type { BoardCard } from '@aibo/protocol'
import { answerView, type ViewLine } from '../../../packages/client/src/view-line.ts'
import type { Actor } from '../src/contract.ts'
import { installDesk } from '../src/desk/index.ts'
import { helpers, parts } from '../src/desk/kit.ts'
import { arrange, layoutOf, pageOf, readView, saveView, viewsOf, withParts } from '../src/desk/views.ts'
import { installWork } from '../src/work/index.ts'
import { live } from './live.ts'

test('the skill names only parts that a view has, and leaves none out', async () => {
  const skill = await readFile(new URL('../skills/views/SKILL.md', import.meta.url), 'utf8')
  const page = skill.slice(skill.indexOf('## Ready parts'), skill.indexOf('## Where the content'))
  const code = [...page.matchAll(/`([^`]+)`/g)].map(([, c]) => c).join('\n') + page
  const has = helpers.match(/return\{([\w,]+)\}\}$/)![1].split(',')
  assert.deepEqual(
    [...has, 'drag', 'drop'].filter((name) => !new RegExp('`' + name + '[(:]|`drop: \\(').test(page)),
    [],
    'told nobody of these'
  )
  const named = new Set([...code.matchAll(/(?<![\w)\]])\.([a-z]+)\b(?!\()/g)].map(([, name]) => name))
  const real = new Set([...parts.matchAll(/\.([a-z]+)/g)].map(([, name]) => name))
  assert.deepEqual(
    [...named].filter((name) => !real.has(name)),
    []
  )
  assert.ok(named.size > 12, [...named].join(' '))
})

test('views', async (t) => {
  const previous = process.env.AIBO_DESKTOP_TOKEN
  process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = previous
  })
  const { owner, project, base, p, w, ctx, origin } = await live(t, [installWork, installDesk])
  const { user } = await owner.api('/api/auth/me')
  const actor = { user, workspaceId: w, role: 'owner', deviceId: owner.deviceId } as Actor
  const id = randomUUID()
  const url = project + '/views/' + id
  const card = async () =>
    ((await owner.api(project + '/board')) as BoardCard[]).find((c) => c.id === id)!
  const save = (html: string) => saveView(ctx, actor, p, id, { title: '진행 보드', html })
  /** Saves a version and answers for the window that draws it. */
  async function draw(html: string, version: number, seen: object) {
    const saving = save(html)
    for (;;) {
      const now = (await owner.api(project + '/board')) as BoardCard[]
      if (now.find((c) => c.id === id)?.payload.view === version) break
      await new Promise((r) => setTimeout(r, 20))
    }
    await owner.api(url + '/drawn', 'POST', { version, ...seen })
    return saving
  }

  await t.test('is served closed off and tells how it drew', async () => {
    const { version, seen } = await draw('<p>하나</p>', 1, { height: 300, problem: 'x is not defined' })
    assert.deepEqual([version, seen?.problem], [1, 'x is not defined'])
    assert.equal((await card()).height, 352)
    const res = await fetch(origin + url + '/1', { headers: { cookie: owner.cookie } })
    const policy = res.headers.get('content-security-policy')!
    for (const rule of [
      'sandbox allow-scripts allow-forms;',
      "default-src 'none'",
      "connect-src 'none'",
      "form-action 'none'"
    ])
      assert(policy.includes(rule), rule)
    assert(!policy.includes('allow-same-origin'))
    const html = await res.text()
    assert.match(html, /<p>하나<\/p>/)
    // One page gets one line, and only with the key it was served with.
    const key = /key:'([\w-]{32})'/.exec(html)![1]
    const line = async (key: string) => (await owner.api(url + '/line', 'POST', { key })).ok
    assert.deepEqual([await line('guess'), await line(key), await line(key)], [false, true, false])
    assert.equal((await fetch(origin + url + '/1')).status, 401)
  })
  await t.test('a new version keeps its place and what was saved in it', async () => {
    await owner.api(url + '/state', 'PUT', { value: { votes: [3, 1] } })
    const before = await card()
    assert.equal((await draw('<p>둘</p>', 2, { height: 500 })).version, 2)
    const after = await card()
    assert.deepEqual([after.x, after.y, after.height], [before.x, before.y, 552])
    assert.deepEqual((await owner.api(url + '/state')).value, { votes: [3, 1] })
    assert.equal((await readView(ctx, actor, p, id))?.html, '<p>둘</p>')
    assert.deepEqual(await viewsOf(ctx, actor, p), [{ id, title: '진행 보드' }])
    // The size belongs to the person from here on.
    await owner.api(url + '/drawn', 'POST', { version: 2, height: 90 })
    assert.equal((await card()).height, 552)
    await owner.api(url + '/state', 'PUT', { value: 'a'.repeat(200_001) }, 413)
    await assert.rejects(save('a'.repeat(400_001)), { code: 'view_too_large' })
  })
  await t.test('C2: a save does not replace what was saved since it was read', async () => {
    const read = async () => await owner.api(url + '/state')
    const { version } = await read()
    const next = await owner.api(url + '/state', 'PUT', { value: { votes: [1] }, version })
    assert.equal(next.version, (await read()).version)
    await owner.api(url + '/state', 'PUT', { value: { votes: [2] }, version }, 409)
    assert.deepEqual((await read()).value, { votes: [1] })
    // Of two at the very same moment one is told, and a page that keeps things itself still writes.
    const both = await Promise.allSettled(
      [3, 4].map((n) => owner.api(url + '/state', 'PUT', { value: n, version: next.version }))
    )
    assert.deepEqual(both.map((one) => one.status).sort(), ['fulfilled', 'rejected'])
    await owner.api(url + '/state', 'PUT', { value: { votes: [3, 1] } })
  })
  await t.test('the last thing entered arrives while the save before it is on its way', async () => {
    const client = {
      request: <T>(path: string, init?: { method?: string; body?: unknown }) =>
        owner.api(path, init?.method, init?.body && JSON.parse(String(init.body))) as Promise<T>
    }
    const options = { client, base: url } as Parameters<typeof answerView>[0]
    const line = { view: id, keeps: true } as ViewLine
    await answerView(options, { type: 'load' }, line)
    await Promise.all(['a', 'ab'].map((value) => answerView(options, { type: 'save', value }, line)))
    assert.equal((await owner.api(url + '/state')).value, 'ab')
    await owner.api(url + '/state', 'PUT', { value: { votes: [3, 1] } })
  })
  await t.test('a page from before the ready parts keeps its look', async () => {
    assert.doesNotMatch(pageOf('<p class="tag">그대로</p>', 'k'), /\.tag\{/)
    const page = pageOf(withParts('<p class="tag">새로</p>'), 'k')
    assert.match(page, /\.tag\{/)
    assert.equal(withParts(withParts('<p>한 번</p>')), withParts('<p>한 번</p>'))
  })
  await t.test('reads its own project only', async () => {
    const issue = await owner.api(project + '/issues', 'POST', {
      title: '첫 이슈',
      dueDate: '2026-12-31'
    })
    const [row] = (await owner.api(url + '/data/issues')).value
    assert.deepEqual([row.id, row.key, row.stage, row.due], [issue.id, 'DR-1', 'backlog', '2026-12-31'])
    const about = (await owner.api(url + '/data/project')).value
    assert.equal(about.name, '드래곤')
    assert(about.states.some((s: { id: string }) => s.id === row.stateId))
    await owner.api(url + '/data/members', 'GET', undefined, 400)
    const other = await owner.api(base + '/projects', 'POST', { name: '다른 일', keyPrefix: 'OT' })
    await owner.api(
      base + '/projects/' + other.id + '/views/' + id + '/data/issues',
      'GET',
      undefined,
      404
    )
  })
  await t.test('moves cards and can put them back', async () => {
    const before = (await layoutOf(ctx, actor, p)).find((c) => c.id === id)!
    assert.equal(before.kind, 'view')
    const old = await arrange(ctx, actor, p, [
      { id, x: 900, y: 40 },
      { id: 'nobody', x: 0, y: 0 }
    ])
    assert.deepEqual([(await card()).x, (await card()).width, old.length], [900, before.width, 1])
    await arrange(ctx, actor, p, old as Parameters<typeof arrange>[3])
    assert.equal((await card()).x, before.x)
  })
  await t.test('does not exist outside of the PC app', async () => {
    process.env.AIBO_DESKTOP_TOKEN = ''
    await owner.api(url + '/data/issues', 'GET', undefined, 404)
    process.env.AIBO_DESKTOP_TOKEN = 'a'.repeat(64)
  })
})
