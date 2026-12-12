import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  link,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import type { WebContents } from 'electron'
import { Project } from '../src/main/project'
import { Folder, hashObject, safeSourcePath, sensitiveText } from '../src/main/project/files'
import { Snapshot } from '../src/main/project/snapshot'
import type {
  ProjectDocument,
  ProjectMatches,
  ProjectQuote,
  ProjectSnapshot
} from '../src/shared/project'
import { searchMatchLineParts } from '../src/shared/file-search/search-match-line-parts'

async function temporary(run: (dir: string) => Promise<void>) {
  const temp = await mkdtemp(join(tmpdir(), 'aibo-project-'))
  try {
    await run(temp)
  } finally {
    await rm(temp, { recursive: true })
  }
}

async function file(dir: string, path: string, contents: string | Buffer) {
  const parts = path.split('/')
  await mkdir(join(dir, ...parts.slice(0, -1)), { recursive: true })
  await writeFile(join(dir, path), contents)
}

const sender = () =>
  Object.assign(new EventEmitter(), { isDestroyed: () => false }) as unknown as WebContents
async function client(project: Project, owner = sender()) {
  const { session } = (await project.invoke(
    'project:start',
    { characterId: 'example' },
    owner
  )) as { session: string }
  const call = <T>(name: string, args: object = {}) =>
    project.invoke('project:' + name, { session, ...args }, owner) as Promise<T>
  return { call, owner, session }
}

function num(value: number) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}
function sha(data: Buffer) {
  return createHash('sha1').update(data).digest()
}

// Entirely synthetic SHA-1 metadata. No Git executable, existing checkout or account.
async function makeRepository(dir: string, packed = false) {
  const objects = new Map<string, { kind: string; bytes: Buffer }>()
  function object(kind: string, content: string | Buffer) {
    const bytes = Buffer.from(content)
    const oid = hashObject(bytes, kind)
    objects.set(oid, { kind, bytes })
    return oid
  }
  const head = object('blob', 'const keep = 1\nconst x = 1\n')
  const index = object('blob', 'const keep = 1\nconst x = 2\n')
  const gone = object('blob', 'previous text\n')
  const tree = object(
    'tree',
    Buffer.concat([
      Buffer.from('100644 code.ts\0'),
      Buffer.from(head, 'hex'),
      Buffer.from('100644 old.md\0'),
      Buffer.from(gone, 'hex')
    ])
  )
  const commit = object('commit', 'tree ' + tree + '\n\nsynthetic\n')
  if (packed) {
    const body = [Buffer.from('PACK'), num(2), num(objects.size)]
    const table: { oid: string; offset: number; crc: number }[] = []
    for (const [oid, { kind, bytes }] of objects) {
      const type = kind === 'blob' ? 3 : kind === 'tree' ? 2 : 1
      const h = (type << 4) | (bytes.length & 15)
      const header = Buffer.from(bytes.length < 16 ? [h] : [h | 128, bytes.length >> 4])
      const payload = Buffer.concat([header, deflateSync(bytes)])
      table.push({ oid, offset: Buffer.concat(body).length, crc: crc32(payload) })
      body.push(payload)
    }
    const pack = Buffer.concat(body)
    const packSha = sha(pack)
    const name = '.git/objects/pack/pack-' + packSha.toString('hex')
    await file(dir, name + '.pack', Buffer.concat([pack, packSha]))
    table.sort((a, b) => a.oid.localeCompare(b.oid))
    const idx = Buffer.concat([
      num(0xff744f63),
      num(2),
      ...Array.from({ length: 256 }, (_, i) =>
        num(table.filter((row) => parseInt(row.oid.slice(0, 2), 16) <= i).length)
      ),
      ...table.map((row) => Buffer.from(row.oid, 'hex')),
      ...table.map((row) => num(row.crc)),
      ...table.map((row) => num(row.offset)),
      packSha
    ])
    await file(dir, name + '.idx', Buffer.concat([idx, sha(idx)]))
  } else {
    for (const [oid, { kind, bytes }] of objects) {
      const wrapped = Buffer.concat([Buffer.from(kind + ' ' + bytes.length + '\0'), bytes])
      await file(dir, '.git/objects/' + oid.slice(0, 2) + '/' + oid.slice(2), deflateSync(wrapped))
    }
  }
  function entry(path: string, oid: string) {
    const header = Buffer.alloc(62)
    header.writeUInt32BE(0o100644, 24)
    Buffer.from(oid, 'hex').copy(header, 40)
    header.writeUInt16BE(path.length, 60)
    return Buffer.concat([
      header,
      Buffer.from(path),
      Buffer.alloc(8 - ((header.length + path.length) % 8))
    ])
  }
  const raw = Buffer.concat([
    Buffer.from('DIRC'),
    num(2),
    num(2),
    entry('code.ts', index),
    entry('old.md', gone)
  ])
  await file(dir, '.git/index', Buffer.concat([raw, sha(raw)]))
  await file(dir, '.git/HEAD', 'ref: refs/heads/main\n')
  if (packed) await file(dir, '.git/packed-refs', commit + ' refs/heads/main\n')
  else await file(dir, '.git/refs/heads/main', commit + '\n')
  await file(dir, '.git/config', '[core]\n\tfsmonitor = invalid-fixture\n')
  await file(dir, '.git/hooks/pre-commit', 'fixture only')
  await file(dir, '.gitattributes', '*.ts filter=fixture\n')
  await file(dir, 'code.ts', 'const keep = 1\nconst x = 3\n')
  await file(dir, 'new.md', '새 글\n')
  return commit
}

for (const packed of [false, true])
  test(
    'read-only HEAD, index, worktree and deletion from ' + (packed ? 'pack' : 'loose objects'),
    () =>
      temporary(async (dir) => {
        const commit = await makeRepository(dir, packed)
        const before = await readFile(join(dir, '.git/index'))
        const p = new Project(async () => dir)
        const { call } = await client(p)
        const snap = await call<ProjectSnapshot>('choose')
        assert.equal(snap.kind, 'git')
        assert.equal(snap.branch, 'main')
        assert.equal(snap.commit, commit.slice(0, 8))
        assert.ok(!JSON.stringify(snap).includes(dir))
        assert.deepEqual(
          snap.files.map((f) => [f.path, f.state, f.staged, f.unstaged]),
          [
            ['code.ts', 'modified', true, true],
            ['new.md', 'untracked', false, true],
            ['old.md', 'deleted', false, true]
          ]
        )
        const args = { revision: snap.revision, file: snap.files[0].id }
        const staged = await call<ProjectDocument>('read', { ...args, mode: 'staged' })
        assert.deepEqual(
          staged.lines.map((l) => l.value),
          ['const keep = 1', 'const x = 1', 'const x = 2']
        )
        const work = await call<ProjectDocument>('read', { ...args, mode: 'working' })
        assert.deepEqual(
          work.lines.map((l) => l.value),
          ['const keep = 1', 'const x = 2', 'const x = 3']
        )
        assert.equal(work.added, 1)
        assert.equal(work.removed, 1)
        const range = { revision: snap.revision, document: work.id, first: 1, last: 2 }
        const quote = await call<ProjectQuote>('quote', range)
        assert.match(quote.text, /-const x = 2\n\+const x = 3/)
        assert.doesNotMatch(quote.text, /keep|aibo-project|\.git/)
        await assert.rejects(call('quote', { ...range, document: staged.id }))
        const deleted = await call<ProjectDocument>('read', {
          ...args,
          file: snap.files[2].id,
          mode: 'working'
        })
        assert.deepEqual(
          deleted.lines.map((l) => l.kind),
          ['remove']
        )
        assert.deepEqual(await readFile(join(dir, '.git/index')), before)
        assert.ok(!(await readdir(join(dir, '.git'))).includes('index.lock'))
        await file(dir, '.git/HEAD', 'ref: refs/heads/changed\n')
        await assert.rejects(call('quote', { ...range, document: deleted.id, first: 0, last: 0 }))
        p.close()
      })
  )

test('CRLF checkout is distinct from staged edits and real working changes', () =>
  temporary(async (dir) => {
    await makeRepository(dir)
    await file(dir, 'code.ts', 'const keep = 1\r\nconst x = 2\r\n')
    const folder = await Folder.open(dir, new AbortController().signal)
    const first = await Snapshot.load(folder)
    const code = first.describe().files.find((f) => f.path === 'code.ts')!
    assert.equal(code.staged, true)
    assert.equal(code.unstaged, true)
    assert.equal(code.workingLineEndingsOnly, true)
    const staged = await first.read(code.id, 'staged')
    assert.equal(staged.lineEndingNote, undefined)
    assert.equal(staged.added, 1)
    assert.equal(staged.removed, 1)
    const work = await first.read(code.id, 'working')
    assert.equal(work.lineEndingNote, '줄바꿈만 다름 · LF → CRLF')
    assert.deepEqual(
      work.lines.map((line) => line.kind),
      ['same', 'same']
    )
    assert.equal(work.added + work.removed, 0)
    const snippet = await first.quote(work.id, 1, 1)
    assert.match(snippet.text, /줄바꿈만 다름 · LF → CRLF/)
    assert.doesNotMatch(snippet.text, /const keep/)

    await file(dir, 'code.ts', 'const keep = 1\r\nconst x = 7\r\n')
    await assert.rejects(first.quote(work.id, 1, 1))
    const second = await Snapshot.load(folder, first)
    const updated = second.describe().files.find((f) => f.path === 'code.ts')!
    assert.equal(updated.workingLineEndingsOnly, undefined)
    const edited = await second.read(updated.id, 'working')
    assert.equal(edited.lineEndingNote, '줄바꿈 변경 · LF → CRLF')
    assert.deepEqual(
      edited.lines.map((line) => line.kind),
      ['same', 'remove', 'add']
    )
    assert.equal(edited.added, 1)
    assert.equal(edited.removed, 1)
  }))

test('Windows newline conversion preserves UTF-8 BOM, final newline and stale checks', () =>
  temporary(async (dir) => {
    const original = '\ufeff안녕하세요\r\n다음 줄\r\n'
    await file(dir, 'test.md', original)
    const folder = await Folder.open(dir, new AbortController().signal)
    const first = await Snapshot.load(folder)
    assert.equal(first.describe().files[0].state, 'same')
    for (const [contents, only] of [
      ['\ufeff안녕하세요\n다음 줄\n', true],
      ['안녕하세요\n다음 줄\n', false],
      ['\ufeff안녕하세요\n다음 줄', false],
      ['\ufeff안녕하세요 \n다음 줄\n', false]
    ] as const) {
      await file(dir, 'test.md', contents)
      const current = await Snapshot.load(folder, first)
      const target = current.describe().files[0]
      assert.equal(target.state, 'modified')
      assert.equal(!!target.workingLineEndingsOnly, only)
      const diff = await current.read(target.id, 'working')
      assert.equal(diff.lineEndingNote, (only ? '줄바꿈만 다름' : '줄바꿈 변경') + ' · CRLF → LF')
      assert.equal(diff.added + diff.removed === 0, only)
    }
    const current = await Snapshot.load(folder, first)
    const doc = await current.read(current.describe().files[0].id, 'working')
    await file(dir, 'test.md', original)
    await assert.rejects(current.quote(doc.id, 0, 0))
  }))

test('only safe ordinary UTF-8 project files appear in tree, search and snippets', () =>
  temporary(async (dir) => {
    await file(dir, 'src/page.ts', '// 첫 줄\nconst note = "본문";\n// 끝\n')
    await file(dir, 'README.md', '읽어보기')
    await file(dir, '.gitignore', 'ignored/\nlocal.json\n')
    await file(dir, 'src/.gitignore', 'hidden.ts\n')
    for (const name of [
      '.env',
      '.env.local',
      'env.json',
      'private.json',
      'ignored/file.ts',
      'src/hidden.ts',
      'local.json',
      'keys/test.ts',
      'node_modules/p/index.ts',
      'dist/index.ts',
      'credentials.json',
      'api-key.txt',
      'secrets.json',
      'cookie.txt',
      'id_rsa',
      'second.txt',
      'old/private.md',
      'assets/data.bin',
      'src/confidential.pem',
      'src/file.exe',
      'src/empty.min.js'
    ])
      await file(dir, name, 'do not include')
    await file(dir, 'src/large.ts', Buffer.alloc(194 * 1024, 97))
    await file(dir, 'src/cache.txt', Buffer.from([0, 1, 2, 3]))
    await file(dir, 'src/settings.ts', 'const key = "ok";\nAPI_KEY = "fixture-only"')
    await file(dir, 'src/keyfile.json', '{}')
    await file(dir, 'src/login.ts', 'password="fixture"')
    await file(dir, 'child/.git', 'gitdir: ../../outside')
    await file(dir, 'child/hidden.ts', 'do not include')
    await link(join(dir, 'second.txt'), join(dir, 'hardlink.txt'))
    if (process.platform !== 'win32') {
      await symlink(join(dir, 'README.md'), join(dir, 'alias.md'))
      await symlink(join(dir, 'src'), join(dir, 'alias'))
    }
    const p = new Project(async () => dir)
    const { call } = await client(p)
    const snap = await call<ProjectSnapshot>('choose')
    assert.equal(snap.kind, 'folder')
    assert.deepEqual(
      snap.files.map((f) => f.path),
      ['README.md', 'src/page.ts']
    )
    const args = { revision: snap.revision }
    const found = await call<ProjectMatches>('search', { ...args, query: '본문' })
    assert.equal(found.hits.length, 1)
    assert.equal(found.hits[0].match.line, 2)
    assert.equal(searchMatchLineParts(found.hits[0].match).match, '본문')
    assert.equal(
      (await call<ProjectMatches>('search', { ...args, query: 'do not include' })).hits.length,
      0
    )
    await assert.rejects(call('read', { ...args, file: '../../etc/passwd', mode: 'source' }))
    const viewed = await call<ProjectDocument>('read', {
      ...args,
      file: found.hits[0].file,
      mode: 'source'
    })
    const range = { ...args, document: viewed.id, first: 1, last: 1 }
    const quote = await call<ProjectQuote>('quote', range)
    assert.ok(quote.text.includes('const note'))
    assert.doesNotMatch(quote.text, /첫 줄|끝|프로젝트 폴더/)
    await assert.rejects(call('quote', { ...range, first: -1 }))
    await assert.rejects(call('quote', { ...range, last: 400 }))
    await file(dir, 'src/page.ts', '변경된 문서')
    await assert.rejects(call('quote', range))
    const newer = await call<ProjectSnapshot>('refresh', args)
    assert.equal(newer.files[1].state, 'modified')
    await assert.rejects(call('read', { ...args, file: found.hits[0].file, mode: 'source' }))
    const diff = await call<ProjectDocument>('read', {
      revision: newer.revision,
      file: newer.files[1].id,
      mode: 'working'
    })
    assert.equal(diff.added, 1)
    assert.equal(diff.removed, 3)
    p.close()
  }))

test('reject arbitrary renderer paths, links, swapped roots and stale sessions', () =>
  temporary(async (dir) => {
    let pickerCalls = 0
    const p = new Project(async () => {
      pickerCalls++
      return dir
    })
    const first = await client(p)
    await assert.rejects(first.call('choose', { path: dir }))
    assert.equal(pickerCalls, 0)
    await file(dir, 'sample/file.ts', 'ok')
    const snap = await first.call<ProjectSnapshot>('choose')
    const args = { revision: snap.revision, file: snap.files[0].id, mode: 'source' }
    const second = await client(p)
    await assert.rejects(second.call('read', { ...args, session: first.session }))
    if (process.platform !== 'win32') {
      await rename(join(dir, 'sample'), join(dir, 'renamed'))
      await symlink(join(dir, 'renamed'), join(dir, 'sample'))
      await assert.rejects(first.call('read', args))
      await assert.rejects(Folder.open(join(dir, 'sample'), new AbortController().signal))
    }
    await client(p, first.owner)
    await assert.rejects(first.call('read', args))
    ;(second.owner as unknown as EventEmitter).emit('did-navigate')
    await assert.rejects(second.call('choose'))
    p.close()
  }))

test('linked git directories are not followed, no config, shell, or hook access', () =>
  temporary(async (dir) => {
    await file(dir, '.git', 'gitdir: ../somewhere')
    await file(dir, 'note.txt', '한글')
    const folder = await Folder.open(dir, new AbortController().signal)
    const snapshot = await Snapshot.load(folder)
    assert.equal(snapshot.describe().kind, 'limited')
    assert.equal(snapshot.describe().files[0].path, 'note.txt')
    for (const name of [
      '../note.txt',
      '/etc/passwd',
      '.git/config',
      '.git/hooks/test',
      '.git/objects/info/alternates',
      'dir/../../note.txt'
    ]) {
      await assert.rejects(folder.read(name, 500), name)
    }
  }))

test('blocked names and visible high-risk text', () => {
  for (const path of [
    '.env',
    '../foo.ts',
    'src/../../file.ts',
    'D:\\user\\foo.txt',
    'src/CON.txt',
    'pub/.ssh/x.md',
    'x\u202etxt.ts',
    'node_modules/src/lib.js',
    'token.js'
  ]) {
    assert.equal(safeSourcePath(path), false, path)
  }
  for (const text of [
    '-----BEGIN PRIVATE KEY-----',
    'client_secret: "not-real"',
    'https://foo:bar@example.org',
    'password=abc',
    'bearer exampletokenabc',
    'ghp_dummyfixturevalue'
  ]) {
    assert.equal(sensitiveText(text), true, text)
  }
})

test('a newly ignored file is rejected even while a quote is awaiting confirmation', () =>
  temporary(async (dir) => {
    await file(dir, 'src/page.ts', 'selected text')
    const folder = await Folder.open(dir, new AbortController().signal)
    const snapshot = await Snapshot.load(folder)
    const doc = await snapshot.read(snapshot.describe().files[0].id, 'source')
    assert.ok((await snapshot.quote(doc.id, 0, 0)).text.includes('selected text'))
    await file(dir, 'src/.gitignore', 'page.ts\n')
    await assert.rejects(snapshot.quote(doc.id, 0, 0), /변경/)
  }))
