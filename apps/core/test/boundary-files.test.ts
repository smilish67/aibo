import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  constants,
  mkdir,
  mkdtemp,
  open,
  rm,
  symlink,
  truncate,
  unlink,
  writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileBy } from '../src/assistant/app-files.ts'
import { plain, textOf } from '../src/assistant/file-text.ts'
import type { ReadSession } from '../src/assistant/read-access.ts'
import { readFiles } from '../src/assistant/reading.ts'
import { installDesk } from '../src/desk/index.ts'
import { membership } from '../src/security/identity.ts'
import { live } from './live.ts'
import { hangulFile, line, word, zip } from './office-files.ts'

async function project(t: TestContext) {
  const { ctx, p, db, owner, w } = await live(t, [installDesk])
  const a = await membership(db, await owner.api('/api/auth/me'), w, true, p)
  const root = await mkdtemp(join(tmpdir(), 'aibo-read-folder-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const folder = join(root, 'project')
  await mkdir(folder)
  const reading: ReadSession = {
    permit: async () => false,
    barred: async () => false,
    valid: async () => false,
    destination: async () => undefined,
    until: () => reading
  }
  const reader = {
    folder,
    known: new Set<string>(),
    want: () => assert.fail('unexpected media'),
    way: { sees: [], own: true },
    reading
  }
  const read = (name: string, from = 0) => readFiles(ctx, a, p, [name], from, reader)
  const find = (name: string) => fileBy(ctx, a, p, folder, name)
  return { folder, root, read, find }
}

test('R5: a parent path, a link out and a folder named like a file give no content', async (t) => {
  const { root, folder, read } = await project(t)
  await writeFile(join(root, 'other.txt'), 'outside marker')
  await symlink(join(root, 'other.txt'), join(folder, 'alias.txt'))
  await mkdir(join(folder, 'minutes.docx'))
  for (const path of ['../other.txt', join(root, 'other.txt'), 'alias.txt', 'minutes.docx']) {
    const result = await read(path)
    assert.equal(result.status, 'refused')
    assert.doesNotMatch(JSON.stringify(result), /outside marker/)
  }
})

test('R5: a replacement link cannot change the file between lookup and reading', async (t) => {
  const { root, folder, find } = await project(t)
  const path = join(folder, 'minutes.txt')
  await writeFile(path, 'original')
  await writeFile(join(root, 'other.txt'), 'outside marker')
  const found = await find('minutes.txt')
  assert.equal(found?.size, 8)
  await unlink(path)
  await symlink(join(root, 'other.txt'), path)
  const bytes = await found!.read()
  if (bytes) assert.equal(bytes.toString(), 'original')
})

test('R5: a file that vanishes after lookup leaves nothing to read', async (t) => {
  const { folder, find } = await project(t)
  const path = join(folder, 'draft.txt')
  await writeFile(path, 'draft')
  const found = await find('draft.txt')
  assert.equal(found?.size, 5)
  await unlink(path)
  assert.equal(await found!.read(), undefined)
})

test('R5: when a file grows past 48 MiB after lookup the reader stops', async (t) => {
  const { folder, find } = await project(t)
  const path = join(folder, 'draft.txt')
  await writeFile(path, 'draft')
  const found = await find('draft.txt')
  assert.equal(found?.size, 5)
  await truncate(path, 48 * 1024 * 1024 + 1)
  assert.equal((await found!.read())?.length, undefined)
})

test('R5: a named pipe is refused without waiting for somebody to write', async (t) => {
  const { folder, read } = await project(t)
  const path = join(folder, 'pipe.txt')
  execFileSync('mkfifo', [path])
  const pending = read('pipe.txt')
  let timer: NodeJS.Timeout | undefined
  try {
    const result = await Promise.race([
      pending,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 3000)
      })
    ])
    if (!result) {
      // Let a stuck blocking open return before tearing the fixture down.
      const writer = await open(path, constants.O_RDWR | constants.O_NONBLOCK)
      try {
        await pending
      } finally {
        await writer.close()
      }
    }
    assert.equal(result?.status, 'refused')
  } finally {
    clearTimeout(timer)
  }
})

test('R4: a single five MiB line can be continued across the four MiB boundary', async (t) => {
  const { folder, read } = await project(t)
  const size = 5 * 1024 * 1024
  await writeFile(join(folder, 'row.txt'), 'a'.repeat(size) + '끝')
  const first = await read('row.txt')
  const tail = await read('row.txt', size - 2)
  assert.match(JSON.stringify(first.data), new RegExp(String(size + 1)))
  assert.equal(tail.text?.endsWith('aa끝'), true)
})

test('R4: both parts of a long line contain complete characters at the suggested offset', async (t) => {
  const { folder, read } = await project(t)
  const line = 'a'.repeat(24999) + '🐾' + 'b'.repeat(25000)
  await writeFile(join(folder, 'row.txt'), line)
  const first = await read('row.txt')
  const next = Number(/from (\d+)/.exec(JSON.stringify(first.data))?.[1])
  assert.equal(Number.isSafeInteger(next), true)
  const second = await read('row.txt', next)
  const parts = [first, second].map((r) => r.text!.split('\n')[1])
  assert.equal(parts.join('') === line, true)
  assert.equal(
    parts.every((part) => Buffer.from(part).toString() === part),
    true
  )
})

test('R4: a UTF-16 table with no byte order mark stays readable', () => {
  const table = 'Team\tDate\n서울\t2030-02-03\n'
  assert.equal(plain(Buffer.from(table, 'utf16le')), table)
})

test('R4: a Word paragraph following two million letters is still available', async () => {
  const document = await word(line('가'.repeat(2_000_001)) + line('마지막 결정'))
  const text = await textOf(document)
  assert.equal(text?.endsWith('마지막 결정'), true)
})

test('R4: the last spreadsheet column keeps its position after a million empty cells', async () => {
  const blank = '<row>' + '<c/>'.repeat(1000) + '</row>'
  const sheet = await zip({
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="예산" r:id="s"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':
      '<Relationships><Relationship Id="s" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml':
      '<worksheet><sheetData>' +
      blank.repeat(1000) +
      '<row r="1001"><c r="XFD1001"><v>27</v></c></row></sheetData></worksheet>'
  })
  const text = await textOf(sheet)
  const row = text?.split('\n').at(-1)?.split('\t')
  assert.equal(row?.[0], '1001')
  assert.equal(row?.length, 16385)
  assert.equal(row?.[16384], '27')
})

test('R5: a compressed document that claims a tiny output or gigabytes is refused', async () => {
  for (const size of [1, 0xfffffffe]) {
    const bytes = await zip({ 'word/document.xml': line('a'.repeat(64000)) })
    const central = bytes.indexOf(Buffer.from('504b0102', 'hex'))
    assert.equal(central > 0, true)
    bytes.writeUInt32LE(size, central + 24)
    assert.equal((await textOf(bytes))?.length, undefined)
  }
})

test('R4: an unreadable second section cannot turn the first into the whole document', async (t) => {
  const { folder, read } = await project(t)
  const section = (s: string) => '<hp:p><hp:t>' + s + '</hp:t></hp:p>'
  const bytes = await zip({
    'Contents/section0.xml': section('앞부분'),
    'Contents/section1.xml': section('뒷부분')
  })
  const central = bytes.lastIndexOf(Buffer.from('504b0102', 'hex'))
  assert.equal(central > 0, true)
  bytes.writeUInt32LE(0xfffffffe, central + 24)
  await writeFile(join(folder, 'draft.hwpx'), bytes)
  const result = await read('draft.hwpx')
  if (result.status !== 'refused' && !result.text?.includes('뒷부분'))
    assert.match(JSON.stringify(result.data ?? []), /partial|incomplete|too large|missing|unreadable/i)
})

test('R5: XML character references decode without expanding document-defined entities', async () => {
  const xml =
    '<!DOCTYPE doc [<!ENTITY sample "do not insert">]><doc>' +
    line('&sample; &amp; &#x1F43E;') +
    '</doc>'
  const value = await textOf(await zip({ 'word/document.xml': xml }))
  assert.equal(value, '&sample; & 🐾')
})

test('R5: a loop in the Hangul directory and a zero-length record finish without repeating text', async () => {
  const bytes = hangulFile(['', '한 번'])
  bytes.writeUInt32LE(3, 1024 + 3 * 128 + 72)
  // Remove the carriage return of the empty paragraph and move the next record up by two bytes.
  bytes.writeUInt32LE(67, 2048)
  bytes.copyWithin(2052, 2054)
  const size = 1024 + 3 * 128 + 120
  bytes.writeUInt32LE(bytes.readUInt32LE(size) - 2, size)
  const text = await textOf(bytes)
  assert.equal(text === undefined || text === '한 번', true)
})

test('R5: a loop in the Hangul sector chain cannot silently repeat the first paragraph', async () => {
  const first = '첫'.repeat(253)
  const bytes = hangulFile([first, '끝'.repeat(253)])
  // Each record fills one sector. Point the first section sector back to itself.
  bytes.writeUInt32LE(3, 512 + 3 * 4)
  assert.equal((await textOf(bytes))?.split('\n').length, undefined)
})

test('R5: a Hangul record claiming four GiB cannot pass as a complete paragraph', async () => {
  const bytes = hangulFile(['첫째', '둘째'])
  bytes.writeUInt32LE(0xfff00043, 2048)
  bytes.writeUInt32LE(0xffffffff, 2052)
  assert.equal(await textOf(bytes), undefined)
})
