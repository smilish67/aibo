// The English sentence in the source is the key. So the sources are read here as the machine reads
// them, and every sentence somebody could see has to be there in all the other languages.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import ts from 'typescript'
// @ts-expect-error plain JavaScript, read when the editor is built
import { needed } from '../../canvas-bridge/editor/texts.mjs'
import {
  everyWay,
  language,
  locale,
  pieces,
  speak,
  Told,
  told,
  tr,
  trIn,
  type Words
} from '../src/index.ts'
import { start } from '../src/start.ts'
import { ja } from '../src/ja.ts'
import { ko } from '../src/ko.ts'
import { zh } from '../src/zh.ts'
import '../src/all.ts'

const root = new URL('../../../', import.meta.url)
const read = (file: string) => readFileSync(new URL(file, root), 'utf8')
const books: Record<string, Words> = { ko, ja, zh }
const sources = execFileSync(
  'git',
  ['ls-files', '-co', '--exclude-standard', 'apps', 'packages', 'scripts'],
  {
    cwd: root,
    encoding: 'utf8'
  }
)
  .split('\n')
  .filter((file) => /\.(tsx?|[cm]js)$/.test(file) && !/\/(tests?|dist|out)\//.test(file))
  .filter((file) => existsSync(new URL(file, root)))

/** The literal texts given to these functions, also the two sides of a choice. */
function said(file: string, functions: string[]) {
  const source = ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)
  const found: { text: string; at: string }[] = []
  const take = (node: ts.Node, at: string) => {
    if (ts.isStringLiteralLike(node)) found.push({ text: node.text, at })
    else if (ts.isParenthesizedExpression(node)) take(node.expression, at)
    else if (ts.isConditionalExpression(node)) {
      take(node.whenTrue, at)
      take(node.whenFalse, at)
    }
  }
  const walk = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      functions.includes(node.expression.text) &&
      node.arguments.length
    ) {
      const { line } = source.getLineAndCharacterOfPosition(node.getStart())
      take(node.arguments[0], `${file}:${line + 1}`)
    }
    ts.forEachChild(node, walk)
  }
  walk(source)
  return found
}
const holes = (text: string) => new Set([...text.matchAll(/\{(\w+)/g)].map((m) => m[1]))
/** A choice between one and many needs no word in a language that has only one form. */
const forms = (text: string) => new Set([...text.matchAll(/\{(\w+)\//g)].map((m) => m[1]))
function complete(book: Words, name: string, wanted: { text: string; at: string }[]) {
  const missing = wanted.filter(({ text }) => !book[text]?.trim()).map(({ text, at }) => `${at} ${text}`)
  assert.deepEqual(missing, [], name + ' lacks these')
  for (const { text } of wanted) {
    const [given, there, optional] = [holes(text), holes(book[text]), forms(text)]
    for (const hole of there)
      assert.ok(given.has(hole), `${name}: {${hole}} does not exist in “${text}”`)
    for (const hole of given)
      assert.ok(there.has(hole) || optional.has(hole), `${name}: {${hole}} is lost in “${text}”`)
  }
}

test('every sentence of the app exists in Korean, Japanese and Chinese, and no other', () => {
  const functions = ['tr', 'rich', 'word', 'trIn', 'everyWay', 'reads']
  const wanted = sources
    .filter((file) => !file.startsWith('apps/desktop/native/'))
    .flatMap((file) => (/\b(tr|rich|word|everyWay)\(/.test(read(file)) ? said(file, functions) : []))
  // The first tool of an app is a file of data, whose words are said by the screens.
  const manifest = 'apps/core/src/apps/manifest.json'
  for (const { label } of JSON.parse(read(manifest)).mobileSheet.widgets)
    if (label) wanted.push({ text: label, at: manifest })
  // What the editor says itself is replaced while it is built.
  for (const text of needed) wanted.push({ text, at: 'texts.mjs' })
  const patches = 'packages/canvas-bridge/editor/upstream.mjs'
  for (const [, , text] of read(patches).matchAll(/__say\(\\?(['"])(.*?)\\?\1[,)]/g))
    wanted.push({ text, at: patches })
  assert.ok(wanted.length > 3000)
  const known = new Set(wanted.map(({ text }) => text))
  for (const [name, book] of Object.entries(books)) {
    complete(book, name, wanted)
    assert.deepEqual(
      Object.keys(book).filter((text) => !known.has(text)),
      [],
      name + ' has too many'
    )
  }
})

test('so does everything the windows of the PC app say outside their pages', () => {
  const native = createRequire(import.meta.url)('../../../apps/desktop/native/words.cjs')
  const wanted = sources
    .filter((file) => /^apps\/desktop\/native\/[^/]+\.cjs$/.test(file))
    .flatMap((file) => said(file, ['tr', 'word']))
  assert.ok(wanted.length > 20)
  // A name that is the same everywhere stands only where it differs.
  const names = ['Aibo']
  for (const name of ['ko', 'ja', 'zh'])
    complete(
      native.books[name],
      name,
      wanted.filter(({ text }) => !names.includes(text))
    )
})

// Words of other languages belong into the catalogues. Here they are what a page or a person may
// write, which has to be understood whatever the app speaks.
const understood = [
  'apps/core/src/arcadia/deeds.ts', // the journal of the time when there was only Korean
  'apps/core/src/arcadia/patterns.ts',
  'apps/core/src/arcadia/vault.ts',
  'apps/core/src/assistant/conversation.ts',
  'apps/core/src/assistant/delegation.ts',
  'apps/core/src/assistant/file-text.ts',
  'apps/core/src/assistant/hand-basis.ts',
  'apps/core/src/assistant/hand-policy.ts',
  'apps/core/src/assistant/live.ts',
  'apps/core/src/assistant/materials.ts',
  'apps/core/src/assistant/mentions.ts',
  'apps/core/src/assistant/model.ts',
  'apps/core/src/assistant/reports.ts',
  'apps/core/src/assistant/speech.ts',
  'apps/core/src/secrets.ts',
  'apps/core/src/work/messages.ts',
  'apps/desktop/native/outline.cjs',
  'apps/desktop/native/words.cjs',
  'apps/desktop/src/global.tsx',
  'packages/client/src/answer-voice.ts',
  'packages/client/src/language.ts',
  'packages/client/src/studio.tsx',
  'packages/client/src/transport.ts',
  'packages/work-ui/src/chat/composer.tsx',
  'packages/work-ui/src/chat/preferences.ts',
  'packages/work-ui/src/feed.ts',
  'packages/words/src/index.ts',
  'packages/words/src/ja.ts',
  'packages/words/src/ko.ts',
  'packages/words/src/zh.ts',
  'scripts/source-release.mjs' // a page of its own, in all four
]
test('the sources themselves are in English', () => {
  const foreign = /[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u
  const lines = sources
    .filter((file) => !understood.includes(file))
    .flatMap((file) =>
      read(file)
        .split('\n')
        .map((line, i) => ({ at: `${file}:${i + 1}`, line }))
    )
    .filter(({ line }) => foreign.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line))
    .map(({ at, line }) => at + ' ' + line.trim())
  assert.deepEqual(lines, [])
})

test('a sentence fills its holes, counts, and stays English where nothing else is known', async () => {
  speak('en')
  assert.equal(tr('Delete {name}', { name: 'Notes' }), 'Delete Notes')
  assert.equal(tr('{n} {n/issue/issues}', { n: 1 }), '1 issue')
  assert.equal(tr('{n} {n/issue/issues}', { n: 3 }), '3 issues')
  assert.equal(tr('Unknown {name}'), 'Unknown {name}', 'a page may show the pattern itself')
  assert.equal(tr('a{gap}b', { gap: false }) + tr('a{gap}b', { gap: undefined }), 'abab')
  assert.equal(tr('Undo§what Aibo did'), 'Undo', 'the sense of a word is never shown')
  assert.equal(locale(), 'en-US')

  speak(() => 'ko')
  assert.equal(language(), 'ko')
  assert.equal(tr('Undo'), '실행 취소')
  assert.equal(tr('Undo§what Aibo did'), '되돌리기')
  assert.equal(trIn('ja', 'Undo'), ja.Undo)
  assert.equal(tr('A sentence nobody translated'), 'A sentence nobody translated')
  assert.deepEqual(new Set(everyWay('Undo')), new Set(['Undo', ko.Undo, ja.Undo, zh.Undo]))
  assert.deepEqual(
    pieces('Delete {name}?', { name: 7 }).filter((piece) => piece === 7),
    [7]
  )

  assert.ok(told(new Told('Only this is for the person')))
  assert.ok(!told(Error('ENOENT: /home/somebody')))

  for (const [wanted, spoken] of [
    ['zh-CN', 'zh'],
    ['ja', 'ja'],
    ['fr', 'en'],
    ['', 'en']
  ]) {
    await start(wanted)
    assert.equal(language(), spoken)
  }
})
