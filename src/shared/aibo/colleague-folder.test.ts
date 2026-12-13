import { expect, it } from 'vitest'
import {
  folderExtension,
  isFolderCategory,
  parseColleagueFolderInput,
  suggestFolderCategory
} from './colleague-folder'

it('normalizes only the last extension and requires a stem and a bounded ASCII suffix', () => {
  expect(folderExtension('공유.최종．ＨＷＰＸ')).toBe('hwpx')
  expect(folderExtension('.설정.백업.7Z')).toBe('7z')
  expect(folderExtension('파일.1234567890abcdef')).toBe('1234567890abcdef')
  for (const name of [
    '',
    '.env',
    '.PDF',
    'README',
    '제목.',
    '확장.한글',
    'x.a-b',
    'x.pdf ',
    'x.1234567890abcdefg',
    '../x.pdf',
    'C:\\x.png'
  ]) {
    expect(folderExtension(name)).toBeUndefined()
    expect(suggestFolderCategory(name)).toBe('other')
  }
})

it.each([
  ['원고.HWP', 'documents'],
  ['공문．ＨＷＰＸ', 'documents'],
  ['보고서.docx', 'documents'],
  ['발표.pdf', 'documents'],
  ['슬라이드.pptx', 'documents'],
  ['예산.xlsx', 'tables'],
  ['내역.csv', 'tables'],
  ['로고.png', 'images'],
  ['샘플.WAV', 'audio'],
  ['녹음.m4a', 'audio'],
  ['영상.m4v', 'video'],
  ['시연.mp4', 'video'],
  ['묶음.tar.gz', 'archives'],
  ['index.test.ts', 'code'],
  ['자료.dat', 'other'],
  ['설명.pdf.exe', 'other'],
  ['이름.constructor', 'other']
])('suggests a category from the final suffix of %s', (name, category) => {
  expect(suggestFolderCategory(name)).toBe(category)
  expect(isFolderCategory(category)).toBe(true)
})

it('does not use an inner extension to classify shortcuts', () => {
  for (const suffix of [
    'LNK',
    'url',
    'scf',
    'website',
    'webloc',
    'desktop',
    'library-ms',
    'search-ms'
  ]) {
    expect(suggestFolderCategory(`파일.pdf.${suffix}`)).toBe('other')
  }
})

const key = { profileId: 'local-default', areaId: 'area-1', personId: 'person-1' }
const file = { name: '발표.pdf', bytes: new Uint8Array([1]) }
const categorized = { ...file, category: 'images' }
const copy = { ...key, action: 'copy', files: [categorized] }

it('preserves uncategorized messages without adding an optional field', () => {
  for (const request of [
    { ...key, action: 'prepare' },
    { ...key, action: 'reveal' },
    { ...copy, files: [file, { name: '빈 파일', bytes: new Uint8Array() }] }
  ]) {
    expect(parseColleagueFolderInput(request)).toStrictEqual(request)
  }
})

it('keeps explicit choices attached to each selected view even for duplicate names', () => {
  const bytes = new Uint8Array([0, 2, 3, 0]).subarray(1, 3)
  Object.defineProperty(bytes, 'byteLength', { value: 4 })
  const parsed = parseColleagueFolderInput({
    ...copy,
    files: [categorized, { ...file, bytes, category: 'other' }]
  })
  expect(parsed).toStrictEqual({
    ...copy,
    files: [categorized, { name: '발표.pdf', bytes: new Uint8Array([2, 3]), category: 'other' }]
  })
  expect(parsed).toHaveProperty('files.1.bytes.buffer.byteLength', 2)
})

it('rejects paths, custom destinations and explicit empty or missing category values', () => {
  for (const category of [
    '../images',
    'images\\nested',
    '/tmp',
    'C:\\temp',
    '기타',
    'Images',
    'images ',
    'constructor',
    '__proto__',
    '',
    null,
    undefined,
    1,
    ['images'],
    {}
  ]) {
    expect(isFolderCategory(category)).toBe(false)
    expect(parseColleagueFolderInput({ ...copy, files: [{ ...file, category }] })).toBeUndefined()
  }
  for (const files of [
    [file, categorized],
    [categorized, file]
  ]) {
    expect(parseColleagueFolderInput({ ...copy, files })).toBeUndefined()
  }
})

it('allows only own data fields for each action, file and array slot', () => {
  for (const request of [
    { ...copy, action: 'prepare' },
    { ...key, action: 'reveal', files: undefined },
    { ...copy, action: 'move' },
    { ...copy, destination: '/tmp' },
    { ...copy, category: 'images' },
    { ...copy, areaId: '../area' },
    { ...copy, files: [{ ...categorized, name: '..\\report.pdf' }] },
    { ...copy, files: [{ ...categorized, sourcePath: '/tmp' }] },
    { ...copy, files: [{ ...file, [Symbol('path')]: '/tmp' }] },
    { ...copy, files: [Object.defineProperty({ ...file }, 'path', { value: '/tmp' })] },
    Object.assign(Object.create({ action: 'copy' }), key, { files: [file], path: '/tmp' }),
    { ...copy, files: [Object.assign(Object.create({ category: 'audio' }), file)] },
    {
      ...copy,
      files: [Object.assign(Object.create({ bytes: file.bytes }), { name: 'x', path: '/tmp' })]
    },
    {
      ...copy,
      files: [
        Object.defineProperty({ ...file }, 'category', { enumerable: true, get: () => 'images' })
      ]
    },
    { ...copy, files: Object.assign([file], { path: '/tmp' }) },
    { ...copy, files: Object.assign([], { length: 1 }) },
    { ...copy, files: Object.defineProperty([], '0', { value: file }) },
    { ...copy, files: Object.defineProperty([], '0', { get: () => file }) }
  ]) {
    expect(parseColleagueFolderInput(request)).toBeUndefined()
  }
})

it('bounds the number and total size of selected byte views before copying', () => {
  const bytes = new Uint8Array(2 * 1024 * 1024)
  const full = Array.from({ length: 16 }, () => ({ ...categorized, bytes }))
  expect(parseColleagueFolderInput({ ...copy, files: full })).toHaveProperty('files.length', 16)
  for (const files of [
    [],
    Array.from({ length: 17 }, () => categorized),
    [...full.slice(1), { ...categorized, bytes: new Uint8Array(bytes.length + 1) }],
    [{ ...categorized, bytes: [1] }],
    [{ ...categorized, bytes: Object.create(Uint8Array.prototype) }],
    [{ ...categorized, bytes: new Uint8Array(new SharedArrayBuffer(1)) }],
    [{ ...categorized, name: ' ' }],
    [{ ...categorized, name: 'a'.repeat(1025) }]
  ]) {
    expect(parseColleagueFolderInput({ ...copy, files })).toBeUndefined()
  }
})
