import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, createHmac, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile, symlink } from 'node:fs/promises'
import { fixture } from './fixture.ts'
import { fakeAgent } from './fake-agent.ts'
import { installDesk } from '../src/desk/index.ts'
import { installAssistant } from '../src/assistant/index.ts'
import { createAnchor } from '../src/desk/tabs.ts'
import { workspaces } from '../src/security/workspaces.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { getArea } from '../src/desk/areas.ts'
import { TabSpace, type DesktopStatus } from '@aibo/protocol'

async function local(t: TestContext) {
  const key = randomBytes(32).toString('hex')
  const before = process.env.AIBO_DESKTOP_TOKEN
  process.env.AIBO_DESKTOP_TOKEN = key
  t.after(() => {
    if (before === undefined) delete process.env.AIBO_DESKTOP_TOKEN
    else process.env.AIBO_DESKTOP_TOKEN = before
  })
  const f = await fixture(t, [
    installDesk,
    installDesktop,
    installCharacters,
    installAssistant,
    async (ctx) => workspaces(ctx, () => {})
  ])
  const pick = (path: string) => ({
    path,
    signature: createHmac('sha256', key)
      .update('folder\0' + path)
      .digest('hex')
  })
  async function api(
    url: string,
    method: 'POST' | 'GET' | 'PUT' | 'PATCH' = 'GET',
    payload?: object,
    status = 200
  ) {
    const r = await f.app.inject({ url, method, payload })
    assert.equal(
      r.statusCode,
      status,
      method + ' ' + url + ' ' + r.statusCode + (r.statusCode >= 400 ? ' ' + r.body.slice(0, 180) : '')
    )
    return r.json()
  }
  return { ...f, api, pick, root: f.base + '/projects/' + f.p }
}
test('Aibo desktop · name-only projects allocate distinct issue keys and working folders, selected directories require the real native picker', async (t) => {
  const { api, db, actor, base, data, pick } = await local(t)
  const path = base + '/projects'
  const first = await api(path, 'POST', { name: '기획' })
  const second = await api(path, 'POST', { name: '조사' })
  assert.deepEqual([first.keyPrefix, second.keyPrefix], ['P', 'P2'])
  assert.equal((await api(path, 'POST', { name: '문서', keyPrefix: 'QA' })).keyPrefix, 'QA')
  await api(path, 'POST', { name: '다른 문서', keyPrefix: 'QA' }, 409)
  const a = await getArea(db, actor, first.id, 'main')
  const b = await getArea(db, actor, second.id, 'main')
  assert.equal(a?.folder, join(data, 'projects', actor.user.id, first.id, 'main'))
  assert.notEqual(a?.folder, b?.folder)
  assert.ok((await stat(a!.folder!)).isDirectory())
  const dir = join(data, 'external')
  await mkdir(dir)
  await writeFile(join(dir, 'keep'), 'original')
  await api(path, 'POST', { name: '선택 오류', area: { directory: { ...pick(data), path: dir } } }, 403)
  const existing = await api(path, 'POST', { name: '기존', area: { directory: pick(dir) } })
  assert.equal(existing.keyPrefix, 'P3')
  assert.equal((await getArea(db, actor, existing.id, 'main'))?.folder, dir)
  assert.equal(await readFile(join(dir, 'keep'), 'utf8'), 'original')
})
test('Aibo desktop · isolated workspaces share documents, never tab layouts or session control', async (t) => {
  const agentHome = await mkdtemp(join(tmpdir(), 'aibo-areas-'))
  const restore = await fakeAgent(agentHome)
  t.after(async () => {
    restore()
    await rm(agentHome, { recursive: true, force: true, maxRetries: 3 })
  })
  const { api, root, p, events, app, ctx, actor } = await local(t)
  // The agent reaches the tools of the app over this computer.
  await app.listen({ port: 0, host: '127.0.0.1' })
  const [main] = await api(root + '/areas')
  const area = await api(root + '/areas', 'POST', { name: '조사' })
  const suffix = '?area=' + area.id
  assert.notEqual(area.folder, main.folder)
  await api(root + '/areas', 'POST', { name: '조사' }, 409)
  await api(root + '/tabs?area=missing', 'GET', undefined, 404)
  const home = await api(root + '/documents', 'POST', { title: '프로젝트 공통 문서' })
  assert.equal((await api(root + '/board' + suffix))[0].id, home.id)
  await api(root + '/instructions' + suffix, 'POST', {
    projectId: p,
    id: randomUUID(),
    prompt: '안녕'
  })
  assert(events.some((e) => e.type === 'aibo:reply' && e.areaId === area.id))
  const work = await createAnchor(ctx, { ...actor, areaId: area.id }, p, {
    title: '조사 작업',
    goalPrompt: '조사 작업'
  })
  const board = TabSpace.parse(await api(root + '/tabs'))
  const terminal = {
    id: 'terminal',
    title: '조사',
    kind: 'terminal',
    anchorId: work.id,
    launch: { agent: 'shell' }
  }
  const tabs = { ...board, tabs: [...board.tabs, terminal], activeTabId: terminal.id }
  await api(root + '/tabs', 'PUT', tabs, 400)
  await api(root + '/tabs' + suffix, 'PUT', tabs)
  assert.deepEqual(await api(root + '/tabs'), board)
  assert.deepEqual(await api(root + '/tabs' + suffix), tabs)
  assert.deepEqual(await api(root + '/anchors'), [])
  assert.deepEqual((await api(root + '/anchors' + suffix))[0].ownedTabIds, ['terminal'])
  // Sessions have their own list on the PC. The canvas keeps to the documents, in every area.
  assert.deepEqual(
    (await api(root + '/board')).map((c: { id: string }) => c.id),
    [home.id]
  )
  assert.deepEqual(
    (await api(root + '/board' + suffix)).map((c: { id: string }) => c.id),
    [home.id]
  )
  const anchor = root + '/anchors/' + work.id
  await api(anchor + '/takeover', 'POST', { tabId: 'terminal' }, 404)
  await api(anchor + '/takeover' + suffix, 'POST', { tabId: 'terminal' })
  assert(events.some((e) => e.type === 'anchor:takeover' && e.areaId === area.id))
  await api(anchor + '/return' + suffix, 'POST', {})
  await api(anchor + suffix, 'PATCH', { status: 'completed' })
  await api(anchor + '/close-tabs' + suffix, 'POST', {})
  assert.deepEqual(await api(root + '/tabs' + suffix), board)
  assert.deepEqual(await api(root + '/tabs'), board)
})
test('Aibo desktop · authorized launch uses stored tab, host, settings and working directory', async (t) => {
  const { api, root, p, base, actor } = await local(t)
  const [area] = await api(root + '/areas')
  const desk = base + '/desktop'
  const initial: DesktopStatus = await api(desk)
  const settings = {
    ...initial.settings,
    brain: { agent: 'off', host: 'local' },
    session: { agent: 'shell' },
    portraitHeight: 390,
    portraitCrop: 'full'
  }
  await api(desk, 'PUT', { settings, character: initial.character })
  assert.deepEqual((await api(desk)).settings, settings)
  await api(
    desk,
    'PUT',
    { settings: { ...settings, voicePort: 4317 }, character: initial.character },
    422
  )
  const board = await api(root + '/tabs')
  const terminal = { id: 't', title: '터미널', kind: 'terminal', launch: { agent: 'shell' } }
  const url = '/api/desktop/terminal/' + p + '/main/t'
  await api(url, 'GET', undefined, 404)
  const space = (tab: object) => ({ ...board, tabs: [...board.tabs, tab], activeTabId: 't' })
  await api(
    root + '/tabs',
    'PUT',
    space({ ...terminal, launch: { agent: 'agy', model: '--unsafe' } }),
    400
  )
  await api(
    root + '/tabs',
    'PUT',
    space({ ...terminal, launch: { agent: 'shell', cwd: '/override' } }),
    400
  )
  await api(root + '/tabs', 'PUT', space(terminal))
  const command = await api(url)
  assert.equal(command.cwd, area.folder)
  assert.equal(command.env, undefined)
  assert.deepEqual(command.args, [])
  assert.match(command.file, /(?:bash|zsh|sh|powershell\.exe|pwsh\.exe)$/i)
  const other = await api(root + '/areas', 'POST', { name: '다른 작업' })
  await api(url.replace('/main/', '/' + other.id + '/'), 'GET', undefined, 404)
  actor.role = 'member'
  await api(desk, 'GET', undefined, 403)
  await api(url, 'GET', undefined, 403)
})
test('Aibo desktop · a linked Git folder creates a real, independent worktree with no user file copied', async (t) => {
  const { api, root, data, pick } = await local(t)
  const repo = join(data, 'Git 폴더')
  await mkdir(repo)
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
    })
  git('init', '-q', '-b', 'main')
  await writeFile(join(repo, 'document.txt'), 'committed')
  git('add', 'document.txt')
  git('-c', 'user.email=t@example.invalid', '-c', 'user.name=Test', 'commit', '-qm', 'First')
  await writeFile(join(repo, 'document.txt'), 'uncommitted')
  const folder = await api(root + '/areas', 'POST', { directory: pick(repo), name: '연결' })
  const work = await api(root + '/areas', 'POST', { from: folder.id, name: '수정', branch: 'aibo/test' })
  assert.equal(work.kind, 'worktree')
  assert.equal((await api(root + '/areas/' + work.id + '/info')).branch, 'aibo/test')
  assert.equal(await readFile(join(work.folder, 'document.txt'), 'utf8'), 'committed')
  assert.equal(await readFile(join(repo, 'document.txt'), 'utf8'), 'uncommitted')
  await api(root + '/areas', 'POST', { from: folder.id, name: '다른 수정', branch: 'aibo/test' }, 422)
  assert.equal((await api(root + '/areas')).length, 3)
  assert.equal(git('branch', '--show-current').trim(), 'main')
})

test('Piper · inspection only accepts a chosen directory and excludes broken or linked model pairs', async (t) => {
  const { api, data, base, pick, actor } = await local(t)
  const root = base + '/desktop/voices',
    dir = join(data, '음성 모델')
  await mkdir(dir)
  await writeFile(join(dir, 'voice.onnx'), 'header')
  await writeFile(join(dir, 'other.onnx'), 'missing setup')
  await writeFile(
    join(dir, 'voice.onnx.json'),
    JSON.stringify({
      audio: { sample_rate: 22050 },
      num_speakers: 2,
      espeak: { voice: 'en-us' },
      phoneme_id_map: {}
    })
  )
  await writeFile(join(dir, 'broken.onnx'), 'test')
  await writeFile(join(dir, 'broken.onnx.json'), '{}')
  await symlink(join(dir, 'voice.onnx'), join(dir, 'link.onnx'))
  await symlink(join(dir, 'voice.onnx.json'), join(dir, 'link.onnx.json'))
  const selected = pick(dir)
  await api(root + '/inspect', 'POST', { ...selected, path: data }, 403)
  const result = await api(root + '/inspect', 'POST', selected)
  assert.equal(result.skipped, 3)
  assert.deepEqual(result.found, [{ file: 'voice.onnx', size: 6, language: 'en-us', speakers: 2 }])
  const status = await api(root)
  assert.deepEqual(status.installed, [])
  assert.equal(status.ready, false)
  assert.equal(status.installing, false)
  actor.role = 'member'
  await api(root, 'GET', undefined, 403)
  await api(root + '/inspect', 'POST', selected, 403)
  await api(root + '/setup', 'POST', {}, 403)
  await api(root + '/import', 'POST', { directory: selected, name: 'voice.onnx' }, 403)
})

test('Aibo desktop · only an explicit model folder can install a character and activation stays separate', async (t) => {
  const { api, actor, data, base, pick } = await local(t)
  const folder = join(data, 'character source')
  await mkdir(folder)
  const file = '봄.model3.json'
  const model = { Version: 3, FileReferences: { Moc: 'model.moc3', Textures: ['face.png'] } }
  await writeFile(join(folder, file), JSON.stringify(model))
  await writeFile(join(folder, 'model.moc3'), 'MOC3test')
  await writeFile(join(folder, 'face.png'), 'opaque')
  await writeFile(join(folder, 'unrelated.txt'), 'ignore')
  const directory = pick(folder)
  const root = base + '/characters'
  const inspect = root + '/local/inspect'
  const install = root + '/local/import'
  await api(inspect, 'POST', { ...directory, path: data }, 403)
  const result = await api(inspect, 'POST', directory)
  assert.equal(result.found[0].file, file)
  assert.equal(result.found.length, 1)
  const added = await api(install, 'POST', { directory, file })
  assert.equal(added.active, false)
  const mount = join(data, 'characters', added.manifest.handle)
  assert.equal(await readFile(join(mount, 'model.moc3'), 'utf8'), 'MOC3test')
  await assert.rejects(stat(join(mount, 'unrelated.txt')))
  assert.equal((await api(root))[0].id, added.id)
  actor.role = 'member'
  await api(inspect, 'POST', directory, 403)
  await api(install, 'POST', { directory, file }, 403)
})
