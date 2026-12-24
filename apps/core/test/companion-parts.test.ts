import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { listening, netstat } from '../src/desktop/servers.ts'
import { changed, source } from '../src/desktop/source.ts'
import { readable, speakingRules, speech, type Language, type Line } from '../src/assistant/speech.ts'
import { internal } from '../src/assistant/page-preview.ts'

function spoken(language: Language, chunks: string[], shown: Language = 'ko') {
  const lines: Line[] = []
  const voice = speech(language, shown, (line) => lines.push(line))
  for (const c of chunks) voice.push(c)
  voice.flush()
  return lines
}

test('sentences are spoken as they arrive, without symbols, code or addresses', () => {
  assert.deepEqual(
    spoken('ko', [
      '안녕하',
      '세요. 버전 3.5를 ',
      '**확인**했어요!\n- [문서](https://a.b/c) 열게요',
      '\n```js\nlet a = 1.\n```\n끝'
    ]).map((l) => l.text),
    ['안녕하세요.', '버전 3.5를 확인했어요!', '문서 열게요', '끝']
  )
  assert.deepEqual(
    spoken('ja', ['今日もお疲れ様。 ⟦오늘도 ', '수고했어요.⟧\nメモを作りました。⟦메모를 만들었어요.⟧']),
    [
      { text: '오늘도 수고했어요.', original: '今日もお疲れ様。' },
      { text: '메모를 만들었어요.', original: 'メモを作りました。' }
    ]
  )
  // A forgotten translation is still heard and shown.
  assert.deepEqual(spoken('ja', ['はい。']), [{ text: 'はい。', original: 'はい。' }])
  assert.equal(readable('はい。 ⟦네.⟧\nどうぞ。 ⟦여기요.⟧'), '네.\n여기요.')
  assert.ok(spoken('ko', ['가'.repeat(900)]).every((l) => l.text.length <= 350))
})

test('a sentence that is whole is not kept back until something follows it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const said: string[] = []
  const voice = speech('ko', 'ko', (line) => said.push(line.text))
  voice.push('네, 바로 ')
  voice.push('정리할게요…')
  assert.deepEqual(said, [])
  t.mock.timers.tick(250)
  assert.deepEqual(said, ['네, 바로 정리할게요…'])
  // The pieces of a number or a name come one soon after the other.
  voice.push('버전 3.')
  t.mock.timers.tick(1000)
  voice.push('5는 README.')
  t.mock.timers.tick(200)
  voice.push('md에 있어요.')
  assert.equal(said.length, 1)
  voice.flush()
  assert.deepEqual(said.splice(1), ['버전 3.5는 README.md에 있어요.'])
  t.mock.timers.tick(1000)
  assert.equal(said.length, 1)
})

test('every language is spoken sentence by sentence, with subtitles only when they differ', () => {
  const said = (which: Language, ...chunks: string[]) => spoken(which, chunks, which).map((l) => l.text)
  assert.deepEqual(said('en', 'Done. The build is 3.5 MB', ' smaller now! Shall I ', 'publish it?'), [
    'Done.',
    'The build is 3.5 MB smaller now!',
    'Shall I publish it?'
  ])
  // Nothing stands between two sentences here, and they still come one by one.
  assert.deepEqual(said('ja', '終わりました。次は', '何を', 'しますか？教えてください'), [
    '終わりました。',
    '次は何をしますか？',
    '教えてください'
  ])
  assert.deepEqual(said('zh', '好了。', '一共改了 3.5 倍！要', '发布吗？'), [
    '好了。',
    '一共改了 3.5 倍！',
    '要发布吗？'
  ])
  // What somebody else is quoted with is no sentence of its own.
  assert.deepEqual(said('ja', '「直りました。', 'もう大丈夫です。」と書いてあります。次へ'), [
    '「直りました。もう大丈夫です。」と書いてあります。',
    '次へ'
  ])
  assert.deepEqual(said('zh', '他说“可以。”然后走了。完'), ['他说“可以。”然后走了。', '完'])
  assert.ok(said('ja', 'あ、'.repeat(400)).every((l) => l.length <= 345 && l.endsWith('、')))
  assert.deepEqual(spoken('ja', ['お疲れ様。 ⟦Well done', ' today.⟧'], 'en'), [
    { text: 'Well done today.', original: 'お疲れ様。' }
  ])
  assert.deepEqual(spoken('ja', ['お疲れ様。'], 'ja'), [{ text: 'お疲れ様。' }])
  assert.equal(readable('好。 ⟦All right.⟧\n没问题。 ⟦No problem.⟧'), 'All right.\nNo problem.')
  assert.equal(readable(' It is ready. '), 'It is ready.')
  assert.match(speakingRules('en', 'en'), /spoken English/)
  assert.doesNotMatch(speakingRules('zh', 'zh'), /⟦/)
  const paired = speakingRules('ja', 'zh')
  assert.match(paired, /You speak Japanese/)
  assert.match(paired, /日本語の文。 ⟦中文字幕⟧/)
  assert.match(paired, /natural Simplified Chinese/)
})

test('page thumbnails open the public web and never this network', async () => {
  for (const address of [
    '104.26.14.99',
    '2606:4700:20::ac43:48ef',
    '::ffff:104.26.14.99',
    '::ffff:681a:e63'
  ])
    assert.equal(internal(address), false, address)
  for (const address of [
    '127.0.0.1',
    '10.1.2.3',
    '192.168.0.4',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:c0a8:4',
    'not-an-address'
  ])
    assert.equal(internal(address), true, address)
})

test('development servers are read from the system, whatever its language', () => {
  assert.deepEqual(
    listening(
      '  sl  local_address rem_address   st\n   0: 0100007F:1435 00000000:0000 0A 0\n   1: 0100007F:0BB8 0100007F:9C40 01 0\n   2: 00000000000000000000000001000000:1F90 0:0 0A'
    ),
    [5173, 8080]
  )
  assert.deepEqual(
    netstat(
      '활성 연결\r\n\r\n  TCP    127.0.0.1:5173    0.0.0.0:0    수신 대기    120\r\n  TCP    [::]:3000    [::]:0    LISTENING    7\r\n  TCP    10.0.0.2:51000    1.2.3.4:443    설정됨    9\r\n'
    ),
    [5173, 3000]
  )
})

test('an opened file shows its changed lines and never leaves the work folder', async (t) => {
  assert.deepEqual(changed('@@ -1 +1,3 @@\n@@ -9,2 +11,0 @@\n@@ -20 +22 @@\n'), [
    [1, 3],
    [22, 22]
  ])
  const root = await mkdtemp(join(tmpdir(), 'aibo-source-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const folder = join(root, 'work')
  await mkdir(folder)
  await writeFile(join(root, 'secret.txt'), 'secret')
  await writeFile(join(folder, 'a.js'), 'let a\n')
  await writeFile(join(folder, 'b.bin'), Buffer.from([1, 0, 2]))
  await symlink(join(root, 'secret.txt'), join(folder, 'link.txt'))
  const { version, ...first } = await source('local', folder, 'a.js')
  assert.deepEqual(first, { path: 'a.js', text: 'let a\n', changed: [] })
  assert.equal((await source('local', folder, 'b.bin')).binary, true)
  // Whoever watches it gets the text again only after it changed.
  assert.deepEqual(await source('local', folder, 'a.js', version), { path: 'a.js', version, same: true })
  await writeFile(join(folder, 'a.js'), 'let a = 1\n')
  const next = await source('local', folder, 'a.js', version)
  assert.deepEqual([next.text, next.version === version], ['let a = 1\n', false])
  // Committing a change clears its mark even while the file stays open and untouched.
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
      cwd: folder
    })
  git('init', '-q')
  git('add', 'a.js')
  git('commit', '-qm', 'first')
  await writeFile(join(folder, 'a.js'), 'let a = 2\n')
  const edited = await source('local', folder, 'a.js')
  assert.deepEqual(edited.changed, [[1, 1]])
  git('commit', '-qam', 'second')
  const saved = await source('local', folder, 'a.js', edited.version)
  assert.deepEqual(saved.changed, [])
  assert.notEqual(saved.version, edited.version)
  for (const path of ['../secret.txt', 'link.txt', '.', 'none.js'])
    await assert.rejects(source('local', folder, path), path)
})
