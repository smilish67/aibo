import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { sql } from '../db/connect.ts'
import { installDesk } from '../src/desk/index.ts'
import { cleanEnv } from '../src/desktop/host.ts'
import { live } from './live.ts'
import { installRelay } from '../src/relay/server.ts'
import { orcaHost, pair, upstream } from '../../../scripts/orca.ts'
import { assistant } from '../src/assistant/index.ts'
import { parseCall, type Decision } from '../src/assistant/toolkit.ts'

const gitStatus: Decision = { name: 'git_status', args: {} }

test('only the local secret holder can register a host, approval binds exact input to exactly one shell and one retry', async (t) => {
  const { p, base, project, origin, data, owner } = await live(t, [
    async (ctx) =>
      assistant(
        await installRelay(ctx),
        async () => null,
        async () => gitStatus
      )(ctx)
  ])
  const root = project + '/terminal/sessions'
  await owner.api(root, 'GET', undefined, 503)
  await owner.api('/api/relay/projects', 'GET', undefined, 401)
  assert.throws(() => upstream('http://insecure.invalid'))
  const key = (await readFile(join(data, '.secrets', 'relay'), 'utf8')).trim()
  const projects = await fetch(origin + '/api/relay/projects', {
    headers: { Authorization: 'Bearer ' + key }
  })
  assert.equal(projects.status, 200)
  assert.equal((await projects.json()).length, 1)
  const requested: string[][] = []
  const actual = process.env.AIBO_ORCA_TEST_WORKTREE
  const host = actual
    ? await orcaHost(actual)
    : await orcaHost('path:/isolated', async (...a) => {
        requested.push(a)
        if (a[0] === 'worktree') return { worktree: { id: '123', path: '/isolated' } }
        if (a[1] === 'create') return { terminal: { handle: 'term_owned', worktreeId: '123' } }
        if (a[1] === 'read')
          return { terminal: { handle: 'term_owned', status: 'running', tail: ['AIBO-TEST-42'] } }
        if (a[1] === 'send') return { send: { handle: 'term_owned', accepted: true } }
        return { close: {} }
      })
  const socket = pair(origin, key, p, host)
  try {
    await once(socket, 'open')
    const api = owner.api
    const session = await api(root, 'POST', {})
    try {
      assert.equal((await api(root))[0].id, session.id)
      await api(root + '/' + randomUUID(), 'GET', undefined, 404)
      const input = root + '/' + session.id + '/input'
      await api(input, 'POST', { text: 'pwd' })
      await api(input, 'POST', { text: 'pwd\nls' }, 400)
      const sample = { text: "printf 'AIBO-TEST-%s\\n' 42", enter: true }
      const { approvalId } = await api(input, 'POST', sample, 409)
      const approvals = await api(base + '/approvals')
      assert.equal(approvals[0].id, approvalId)
      assert.ok(!JSON.stringify(approvals).includes('AIBO-TEST-'))
      assert.ok(!requested.flat().some((x) => x.includes('printf')))
      await api(base + '/approvals/' + approvalId, 'POST', { decision: 'approve' })
      await api(input, 'POST', { ...sample, text: 'printf something-else', approvalId }, 403)
      await api(input, 'POST', { ...sample, approvalId })
      await api(input, 'POST', { ...sample, approvalId }, 403)
      let screen
      for (let n = 0; n < 10; n++) {
        screen = await api(root + '/' + session.id)
        if (screen.text.includes('AIBO-TEST-42')) break
        await delay(450)
      }
      assert.ok(screen.text.includes('AIBO-TEST-42'), 'expected an actual rendered result')
      assert.equal((await api(root + '/' + session.id + '?cursor=' + screen.cursor)).text, '')
      for (const key of ['arrowUp', 'arrowDown', 'tab', 'ctrlC']) await api(input, 'POST', { key })
      if (!actual) assert.equal(requested.flat().filter((x) => x.includes('printf')).length, 1)
      if (actual) {
        const answer = await api(project + '/instructions', 'POST', {
          id: randomUUID(),
          projectId: p,
          prompt: 'git status'
        })
        assert.ok(answer.text.includes('## '))
        t.diagnostic(
          'Orca host rendered the marker, handled four keys and returned git status for the paired worktree'
        )
      }
    } finally {
      await host({ op: 'close', id: session.id })
      assert.deepEqual(await api(root), [])
    }
  } finally {
    socket.terminate()
  }
})

test('without a model, a signed-in Git status request links to settings without reading the worktree', async (t) => {
  for (const key of ['AIBO_DESKTOP_TOKEN', 'AIBO_MODEL_URL', 'AIBO_MODEL', 'AIBO_MODEL_KEY']) {
    const previous = process.env[key]
    delete process.env[key]
    t.after(() => {
      if (previous !== undefined) process.env[key] = previous
    })
  }
  let reads = 0
  const { owner, p, project } = await live(t, [
    installDesk,
    async (ctx) => {
      const relay = await installRelay(ctx)
      await assistant({
        read: (...args) => {
          reads++
          return relay.read!(...args)
        }
      })(ctx)
    }
  ])
  const answer = await owner.api(project + '/instructions', 'POST', {
    id: randomUUID(),
    projectId: p,
    prompt: 'git status'
  })
  assert.equal(reads, 0)
  assert.match(answer.text, /연결된 모델이 없어요.*아이보 설정/)
  assert.deepEqual(answer.links, [{ kind: 'settings', page: 'brain', label: '모델 설정' }])
  assert.deepEqual(await owner.api(project + '/board'), [])
})

async function desktop(t: TestContext) {
  const previous = process.env.AIBO_DESKTOP_TOKEN
  const token = randomBytes(32).toString('hex')
  process.env.AIBO_DESKTOP_TOKEN = token
  t.after(() => {
    if (previous === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = previous
  })
  const transcript: unknown[] = []
  const tiers: number[] = []
  let decision: Decision = gitStatus
  const server = await live(t, [
    installDesk,
    async (ctx) => {
      const guard = ctx.security.guard
      ctx.security.guard = async (actor, action) => {
        if (action.action === 'terminal.status') tiers.push(action.tier)
        return guard(actor, action)
      }
      ctx.hooks.transcript = async (_actor, _id, event) => {
        transcript.push(event)
      }
      await assistant(
        await installRelay(ctx),
        async () => assert.fail('Unexpected synthesis'),
        async (_actor, turn) => {
          assert.ok(!/private-|nested|스테이징/.test(JSON.stringify(turn)))
          return decision
        }
      )(ctx)
    }
  ])
  const { owner, project, p } = server
  const api = owner.api
  const ask = async (prompt = 'git status', area = 'main', status = 200) =>
    (
      await api(
        project + '/instructions?area=' + area,
        'POST',
        {
          id: randomUUID(),
          projectId: p,
          prompt
        },
        status
      )
    ).text
  const [{ folder }] = await api(project + '/areas')
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
      cwd: folder,
      env: { ...cleanEnv(), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      encoding: 'utf8'
    })
  git('init', '-q', '-b', 'private-branch')
  await writeFile(join(folder, 'private-file'), 'first')
  git('add', '.')
  git('commit', '-qm', 'first')
  const script = (next: Decision) => {
    decision = next
  }
  return { ...server, token, api, ask, folder, git, tiers, transcript, script }
}

test('embedded Git status counts only changes in the requested worktree, without paths or writes', async (t) => {
  const { api, project, base, ask, folder, git, tiers, token, transcript, script } = await desktop(t)
  assert.match(await ask(), /변경된 파일이 없어요/)
  assert.deepEqual(tiers, [0])

  const areas = project + '/areas'
  const work = await api(areas, 'POST', { name: '별도', from: 'main' })
  await writeFile(join(work.folder, 'private-file'), 'only in worktree')
  for (const prompt of ['깃 상태 알려줘', 'Git 상태 알려 줘'])
    assert.match(await ask(prompt, work.id), /스테이징 0.*수정 1.*미추적 0.*충돌 0/)
  assert.match(await ask(), /변경된 파일이 없어요/)
  await ask('git status', randomUUID(), 404)

  const child = join(folder, 'nested')
  await mkdir(child)
  const directory = {
    path: child,
    signature: createHmac('sha256', token)
      .update('folder\0' + child)
      .digest('hex')
  }
  const nested = await api(areas, 'POST', { name: '하위', directory })
  assert.match(await ask('git status', nested.id), /Git 저장소/)
  await writeFile(join(child, 'private-a'), 'a')
  await writeFile(join(child, 'private-b'), 'b')
  await writeFile(join(folder, 'private-file'), 'staged')
  git('add', 'private-file')
  await writeFile(join(folder, 'private-file'), 'edited again')
  const index = join(folder, '.git', 'index')
  const before = await stat(index)
  const answer = await ask('깃 상태 알려줘')
  assert.match(answer, /스테이징 1.*수정 1.*미추적 2.*충돌 0/)
  assert.equal((await stat(index)).mtimeMs, before.mtimeMs)
  assert.doesNotMatch(JSON.stringify([answer, transcript]), /private-|nested/)
  assert.deepEqual(await api(project + '/board'), [])
  assert.deepEqual(await api(base + '/approvals'), [])

  git('commit', '-qam', 'staged')
  git('switch', '-qc', 'other', 'HEAD~1')
  await writeFile(join(folder, 'private-file'), 'other')
  git('commit', '-qam', 'other')
  assert.throws(() => git('merge', 'private-branch'))
  assert.match(await ask(), /스테이징 0.*수정 0.*미추적 2.*충돌 1/)

  await writeFile(join(child, '.git'), await readFile(join(work.folder, '.git')))
  assert.match(await ask('git status', nested.id), /읽지 못했어요/)

  const count = tiers.length
  script({ name: 'reply', text: 'model fallback' })
  for (const prompt of ['git status --short', 'git status ../', 'git status; pwd', 'git push']) {
    assert.equal(parseCall('git_status', { command: prompt }), undefined)
    assert.equal(await ask(prompt), 'model fallback')
  }
  assert.equal(tiers.length, count)
})

test('embedded Git status rejects other users, projects, areas and unsupported hosts', async (t) => {
  const { api, project, base, ask, db, w, owner, p, origin } = await desktop(t)
  const work = await api(project + '/areas', 'POST', { name: '추가' })
  const second = await api(base + '/projects', 'POST', { name: '두 번째' })
  await api(
    base + '/projects/' + second.id + '/instructions?area=' + work.id,
    'POST',
    {
      id: randomUUID(),
      projectId: second.id,
      prompt: 'git status'
    },
    404
  )
  await db.rows(sql`UPDATE project_areas SET host='wsl:Unavailable' WHERE id=${work.id}`)
  assert.match(await ask('git status', work.id), /로컬/)
  const registration = await fetch(origin + '/api/auth/register', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Other', email: 'other@example.invalid', password: randomUUID() })
  })
  const other = (await registration.json()).user.id
  await db.rows(
    sql`INSERT INTO workspace_members(workspace_id,user_id,role) VALUES(${w},${other},'owner')`
  )
  const response = await fetch(origin + project + '/instructions', {
    method: 'POST',
    headers: {
      origin,
      'content-type': 'application/json',
      cookie: registration.headers.get('set-cookie')!.split(';')[0]
    },
    body: JSON.stringify({ id: randomUUID(), projectId: p, prompt: '깃 상태 알려줘' })
  })
  assert.equal(response.status, 403)
  assert.equal((await response.json()).code, 'operator_only')
  await db.rows(sql`UPDATE project_areas SET user_id=${other} WHERE id=${work.id}`)
  await ask('git status', work.id, 404)
  await db.rows(
    sql`UPDATE workspace_members SET role='member' WHERE workspace_id=${w} AND user_id=${owner.userId}`
  )
  await ask('git status', 'main', 403)
})

test('status ignores executable hooks and refuses custom filters, then recovers', async (t) => {
  const { ask, folder, git } = await desktop(t)
  const marker = join(folder, 'ran')
  const script = '#!/bin/sh\necho hook > ran\n'
  await writeFile(join(folder, '.git', 'hooks', 'post-index-change'), script, { mode: 0o755 })
  git('config', 'core.fsmonitor', '.git/hooks/post-index-change')
  git('config', 'status.submoduleSummary', 'true')
  await writeFile(join(folder, 'private-file'), 'new content')
  assert.match(await ask(), /수정 1/)
  assert.equal(existsSync(marker), false)
  await writeFile(join(folder, '.gitattributes'), 'private-file filter=custom\n')
  git('config', 'filter.custom.clean', 'echo filter > ran')
  assert.match(await ask(), /안전하게/)
  assert.equal(existsSync(marker), false)
  git('config', '--unset', 'filter.custom.clean')
  assert.match(await ask(), /수정 1.*미추적 1/)
  await writeFile(join(folder, '.git', 'extra'), '[filter "custom"]\nclean = echo filter > ran\n')
  git('config', 'include.path', 'extra')
  assert.match(await ask(), /안전하게/)
  assert.equal(existsSync(marker), false)
})

test('status does not inspect a dirty submodule or run its monitor', async (t) => {
  const { ask, folder, git } = await desktop(t)
  git('init', '-q', 'module')
  git('-C', 'module', 'commit', '--allow-empty', '-qm', 'submodule')
  const head = git('-C', 'module', 'rev-parse', 'HEAD').trim()
  git('update-index', '--add', '--cacheinfo', '160000,' + head + ',module')
  git('commit', '-qm', 'gitlink')
  await writeFile(join(folder, 'module', 'untracked'), 'dirty')
  const monitor = join(folder, 'module', '.git', 'monitor')
  await writeFile(monitor, '#!/bin/sh\necho invoked > ran\n', { mode: 0o755 })
  git('-C', 'module', 'config', 'core.fsmonitor', '.git/monitor')
  git('config', 'status.submoduleSummary', 'true')
  assert.match(await ask(), /변경된 파일이 없어요/)
  assert.equal(existsSync(join(folder, 'module', 'ran')), false)
})

test('status never refreshes the shared index timestamp', async (t) => {
  const { ask, folder, git } = await desktop(t)
  git('update-index', '--split-index')
  const directory = join(folder, '.git')
  const shared = (await readdir(directory)).find((name) => name.startsWith('sharedindex.'))!
  const file = join(directory, shared)
  const before = await stat(file)
  assert.match(await ask(), /분할 인덱스/)
  assert.equal((await stat(file)).mtimeMs, before.mtimeMs)
})

test('a paired project cannot override an embedded area, hosted status still uses its relay', async (t) => {
  const { ask, origin, data, p } = await desktop(t)
  const key = (await readFile(join(data, '.secrets', 'relay'), 'utf8')).trim()
  let calls = 0
  const socket = pair(origin, key, p, async (job) => {
    assert.deepEqual(job, { op: 'status' })
    calls++
    return 'paired result'
  })
  try {
    await once(socket, 'open')
    assert.match(await ask(), /변경된 파일이 없어요/)
    assert.equal(calls, 0)
    delete process.env.AIBO_DESKTOP_TOKEN
    assert.equal(await ask(), 'paired result')
    assert.equal(calls, 1)
  } finally {
    socket.terminate()
  }
})
