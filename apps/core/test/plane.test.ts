import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { connect } from '../db/connect.ts'
import { createApp } from '../src/app.ts'
import { installSecurity } from '../src/security/index.ts'
import { installWork } from '../src/work/index.ts'

test('Plane · authenticated issue graph, assignments, archive, view locks and intake review', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'plane-'))
  const app = await createApp(
    await connect(process.env.WORK_TEST_DATABASE_URL ?? 'sqlite:' + join(dir, 'check.sqlite')),
    [installSecurity, installWork],
    dir
  )
  t.after(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  async function account(name: string) {
    const login = { email: randomUUID() + '@example.invalid', password: randomUUID() }
    const reg = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { name, ...login }
    })
    assert.equal(reg.statusCode, 200)
    const cookie = reg.cookies[0]
    async function request(
      url: string,
      body?: Record<string, unknown>,
      method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' = body ? 'POST' : 'GET',
      status = 200
    ) {
      const res = await app.inject({
        url,
        method,
        payload: body,
        cookies: { [cookie.name]: cookie.value }
      })
      assert.equal(res.statusCode, status, method + ' ' + url.split('?')[0])
      return res.json()
    }
    async function otherDevice() {
      const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: login })
      assert.equal(res.statusCode, 200)
      const device = res.cookies[0]
      return (url: string, method: 'GET' | 'DELETE' | 'POST' = 'DELETE') =>
        app.inject({ method, url, cookies: { [device.name]: device.value } })
    }
    return { id: reg.json().user.id as string, request, otherDevice }
  }
  const owner = await account('소유자'),
    member = await account('구성원'),
    guest = await account('게스트')
  const api = owner.request
  const ws = '/api/workspaces/' + (await api('/api/workspaces'))[0].id
  const a = ws + '/projects/' + (await api(ws + '/projects', { name: '기획', keyPrefix: 'PLAN' })).id
  const b = ws + '/projects/' + (await api(ws + '/projects', { name: '편집', keyPrefix: 'EDIT' })).id
  const catalog = ws + '/issue-catalog'
  await member.request(catalog, undefined, 'GET', 403)
  await api(ws + '/invites', { userId: member.id })
  await api(ws + '/invites', { userId: guest.id, role: 'guest' })
  const create = a + '/issues',
    items = ws + '/issues/'
  await guest.request(create, { title: '쓰기 제한' }, 'POST', 403)
  for (const title of [' ', 't'.repeat(256)]) await api(create, { title }, 'POST', 400)
  const root = await api(create, {
    title: 'a'.repeat(255),
    assigneeIds: [member.id, owner.id],
    startDate: '2027-01-08',
    dueDate: '2027-01-08'
  })
  assert.equal(root.issueKey, 'PLAN-1')
  assert.equal(root.assigneeId, member.id)
  assert.deepEqual((await api(ws + '/issues?assigneeId=' + owner.id))[0].assigneeIds, [
    member.id,
    owner.id
  ])
  const path = items + root.id
  await api(path, { dueDate: '2027-01-07' }, 'PATCH', 400)
  await api(path, { assigneeIds: [owner.id, owner.id] }, 'PATCH', 400)
  await api(path, { assigneeIds: ['unknown'] }, 'PATCH', 400)
  await api(path, { links: ['javascript:alert(1)'] }, 'PATCH', 400)
  await api(path, { links: ['https://person:input@example.invalid'] }, 'PATCH', 400)
  await api(path, { attachmentIds: [randomUUID()] }, 'PATCH', 400)
  const child = await api(create, { title: '자식', parentId: root.id })
  const nested = await api(create, { title: '손자', parentId: child.id })
  await api(path, { parentId: nested.id }, 'PATCH', 409)
  const foreign = await api(b + '/issues', { title: '다른 프로젝트' })
  await api(path, { relatedIds: [foreign.id] }, 'PATCH', 400)
  await api(path, { parentId: foreign.id }, 'PATCH', 400)
  const updated = await api(
    path,
    {
      priority: 'urgent',
      links: ['https://example.invalid/reference'],
      relatedIds: [child.id],
      assigneeIds: [owner.id]
    },
    'PATCH'
  )
  assert.equal(updated.assigneeId, owner.id)
  assert.equal(updated.parentId, null)
  assert.equal(updated.links.length, 1)
  const history = await api(path + '/activity')
  assert.equal(history.length, 2)
  assert.deepEqual(history.at(-1).changes.priority, ['none', 'urgent'])
  assert(!JSON.stringify(history).includes('example.invalid'))
  await member.request(path + '/subscription', { subscribed: true }, 'PUT')
  assert.equal((await api(path)).subscribed, false)
  assert.equal((await member.request(path)).subscribed, true)
  await guest.request(path + '/subscription', { subscribed: true }, 'PUT', 403)
  await api(path, { archived: true }, 'PATCH')
  await api(path, { title: '차단' }, 'PATCH', 409)
  await member.request(path + '/comments', { bodyMd: '차단' }, 'POST', 409)
  await api(path, { archived: false }, 'PATCH')
  const views = a + '/issue-views'
  const data = {
    name: '개발',
    locked: false,
    config: {
      layout: 'kanban',
      group: 'state',
      subGroup: 'priority',
      order: 'dueDate',
      desc: true,
      empty: false,
      properties: ['state', 'label'],
      filters: { priority: 'urgent' }
    }
  }
  const saved = await member.request(views, data)
  assert.equal(
    (await api(catalog)).libraries.flatMap((x: { views: unknown[] }) => x.views)[0].name,
    data.name
  )
  await api(views + '/' + saved.id, data, 'PATCH', 403)
  await member.request(views + '/' + saved.id, { ...data, locked: true }, 'PATCH')
  await member.request(views + '/' + saved.id, data, 'PATCH', 403)
  await api(views + '/' + saved.id + '/unlock', {}, 'PATCH', 403)
  await member.request(views + '/' + saved.id + '/unlock', {}, 'PATCH')
  await member.request(views + '/' + saved.id, data, 'PATCH')
  const intake = a + '/issue-intake'
  await api(intake, undefined, 'GET', 409)
  const settings = { timezone: 'Asia/Seoul', views: 1, cycles: 1, modules: 0, intake: 1 }
  await member.request(a + '/issue-settings', settings, 'PUT', 403)
  await api(a + '/issue-settings', settings, 'PUT')
  const ticket = await member.request(intake, { title: '검토', descriptionMd: '초안' })
  const review = intake + '/' + ticket.id
  await member.request(review, { action: 'decline' }, 'PATCH', 403)
  await api(review, { action: 'snooze', until: '2001-01-01' }, 'PATCH', 400)
  await api(review, { action: 'snooze', until: '2099-02-01' }, 'PATCH')
  assert.equal((await api(intake))[0].snoozedUntil, '2099-02-01')
  await api(review, { action: 'snooze', until: null }, 'PATCH')
  await api(review, { action: 'duplicate', issueId: foreign.id }, 'PATCH', 404)
  await api(review, { action: 'accept', issue: { title: '접수', parentId: foreign.id } }, 'PATCH', 400)
  const accepted = await api(review, { action: 'accept', issue: { title: '접수' } }, 'PATCH')
  assert.equal(accepted.issue.issueKey, 'PLAN-4')
  await api(review, { action: 'accept', issue: { title: '중복' } }, 'PATCH', 409)
  assert.equal((await api(create)).length, 4)
  const secondSession = await owner.otherDevice()
  const { deviceId } = await api(catalog)
  const expected = { deviceId, title: root.title }
  await api(
    path,
    { title: '로그인 불일치', expected: { ...expected, deviceId: randomUUID() } },
    'PATCH',
    403
  )
  await member.request(path, { descriptionMd: '다른 편집' }, 'PATCH')
  await api(path, { title: '저장한 제목', expected }, 'PATCH')
  assert.equal(
    (await api(path, { title: '늦게 도착한 수정', expected }, 'PATCH', 409)).code,
    'edit_conflict'
  )
  const latest = await api(path)
  assert.equal(latest.title, '저장한 제목')
  assert.equal(latest.descriptionMd, '다른 편집')
  const trash = a + '/trash'
  const restore = (id: string) => trash + '/' + id + '/restore'
  const other = await api('/api/workspaces', {
    name: '별도 공간',
    slug: 'plane-' + randomUUID().slice(0, 8)
  })
  const foreignTrash = '/api/workspaces/' + other.id + '/projects/' + a.split('/').at(-1) + '/trash'
  await guest.request(trash, undefined, 'GET', 403)
  await guest.request(path, undefined, 'DELETE', 403)
  await api(path + '?permanent=true', undefined, 'DELETE', 400)
  await api(path + '?approvalId=old', undefined, 'DELETE', 400)
  await api(items + child.id, { relatedIds: [root.id] }, 'PATCH')
  await api(path + '/comments', { bodyMd: '보존할 댓글' })
  await api(path, { archived: true }, 'PATCH')
  const before = await api(path)
  const audit = await api(path + '/activity')
  const { trashId } = await api(path, undefined, 'DELETE')
  assert(trashId)
  assert.equal((await secondSession(trash, 'GET')).json()[0].targetId, root.id)
  assert.deepEqual(await api(ws + '/approvals'), [])
  assert.equal((await api(create)).length, 3)
  assert.equal((await api(trash)).length, 1)
  assert.deepEqual(await api(b + '/trash'), [])
  assert(!('snapshot' in (await api(trash))[0]))
  await api(foreignTrash, undefined, 'GET', 404)
  for (const endpoint of [path, path + '/comments', path + '/activity'])
    await api(endpoint, undefined, 'GET', 404)
  await api(path, { archived: false }, 'PATCH', 404)
  await api(path + '/comments', { bodyMd: '차단' }, 'POST', 404)
  await api(path + '/subscription', { subscribed: true }, 'PUT', 404)
  await api(path, undefined, 'DELETE', 404)
  await api(items + child.id, { parentId: root.id }, 'PATCH', 400)
  await api(items + child.id, { relatedIds: [root.id] }, 'PATCH', 400)
  const detached = await api(items + child.id, { priority: 'low', relatedIds: [nested.id] }, 'PATCH')
  assert.equal(detached.parentId, null)
  assert.deepEqual(detached.relatedIds, [nested.id])
  assert(!JSON.stringify(await api(items + child.id + '/activity')).includes(root.id))
  await guest.request(restore(trashId), {}, 'POST', 403)
  await api(b + '/trash/' + trashId + '/restore', {}, 'POST', 404)
  await api(foreignTrash + '/' + trashId + '/restore', {}, 'POST', 404)
  const races = await Promise.all([
    secondSession(restore(trashId), 'POST'),
    secondSession(restore(trashId), 'POST')
  ])
  assert.deepEqual(races.map((r) => r.statusCode).sort(), [200, 404])
  assert.deepEqual(await api(path), before)
  assert.deepEqual(await api(path + '/activity'), audit)
  assert.equal((await api(path + '/comments'))[0].bodyMd, '보존할 댓글')
  assert.equal((await api(items + child.id)).parentId, root.id)
  assert.deepEqual((await api(items + child.id)).relatedIds.sort(), [nested.id, root.id].sort())
  assert.equal((await member.request(path)).subscribed, true)
  const repeated = await member.request(path, undefined, 'DELETE')
  assert.notEqual(repeated.trashId, trashId)
  await api(restore(trashId), {}, 'POST', 404)
  await api(path, undefined, 'GET', 404)
  await api(restore(repeated.trashId), {})
  await api(path, { archived: false }, 'PATCH')

  // Explicit edits, even assigning then clearing, must beat stale memberships.
  for (const [kind, key] of [
    ['labels', 'labelIds'],
    ['cycles', 'cycleId'],
    ['modules', 'moduleId']
  ] as const) {
    const resource = a + '/' + kind
    const data = {
      name: '검수',
      ...(kind === 'labels'
        ? { color: '#ff00aa' }
        : kind === 'cycles'
          ? { startDate: '2026-01-01' }
          : { description: '모듈 설명', leadId: member.id })
    }
    const target = await api(resource, data)
    const url = resource + '/' + target.id
    const value = (id: string) => (kind === 'labels' ? [id] : id)
    const empty = kind === 'labels' ? [] : null
    for (const id of [root.id, child.id, nested.id])
      await api(items + id, { [key]: value(target.id) }, 'PATCH')
    await guest.request(url, undefined, 'DELETE', 403)
    await api(b + '/' + kind + '/' + target.id, undefined, 'DELETE', 404)
    const hidden = await api(items + nested.id, undefined, 'DELETE')
    const deleted = await api(url, undefined, 'DELETE')
    assert.equal(deleted.id, target.id)
    assert.deepEqual((await api(path))[key], empty)
    await api(url, undefined, 'GET', 404)
    await api(url, { name: '차단' }, 'PATCH', 404)
    await api(url, undefined, 'DELETE', 404)
    await api(items + child.id, { [key]: value(target.id) }, 'PATCH', 400)
    const blocker = await api(resource, data)
    await api(items + child.id, { [key]: value(blocker.id) }, 'PATCH')
    await api(items + child.id, { [key]: empty }, 'PATCH')
    await api(path, { priority: 'medium' }, 'PATCH')
    const undo = restore(deleted.trashId)
    await guest.request(undo, {}, 'POST', 403)
    assert.equal((await api(undo, {}, 'POST', 409)).code, 'trash_name_conflict')
    await api(resource + '/' + blocker.id, { name: '같은 이름 해소' }, 'PATCH')
    assert.equal((await member.request(undo, {})).skipped, 1)
    assert.deepEqual(await api(url), target)
    assert.deepEqual((await api(path))[key], value(target.id))
    assert.deepEqual((await api(items + child.id))[key], empty)
    await api(restore(hidden.trashId), {})
    assert.deepEqual((await api(items + nested.id))[key], value(target.id))
    await api(undo, {}, 'POST', 404)
  }
  const room = await api(ws + '/channels', {
    name: '복원 검사',
    kind: 'public',
    projectId: a.split('/').at(-1)
  })
  const messages = ws + '/channels/' + room.id + '/messages'
  const message = await api(messages, { contentMd: '보존할 대화' })
  const promoted = await api(messages + '/' + message.id + '/promote', {})
  const linked = await api(items + promoted.id, undefined, 'DELETE')
  await api(restore(linked.trashId), {})
  assert.equal((await api(ws + '/messages/' + message.id)).linkedIssueId, promoted.id)
  assert.equal((await api(messages + '/' + message.id + '/promote', {})).id, promoted.id)
  assert.deepEqual(await api(ws + '/approvals'), [])
  assert.deepEqual(await api(trash), [])
  const final = await api(path, undefined, 'DELETE')
  await api(ws + '/members/' + member.id, undefined, 'DELETE')
  await member.request(trash, undefined, 'GET', 403)
  await member.request(restore(final.trashId), {}, 'POST', 403)
  await api(restore(final.trashId), {})
  for (const endpoint of [catalog, path, path + '/activity', intake])
    await member.request(endpoint, undefined, 'GET', 403)
  await member.request(path, { priority: 'low' }, 'PATCH', 403)
})
