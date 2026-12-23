import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { irreversible } from '../src/desktop/gate.ts'
import { listening, netstat } from '../src/desktop/servers.ts'
import { changed, source } from '../src/desktop/source.ts'
import { readable, speakingRules, speech, type Language, type Line } from '../src/assistant/speech.ts'
import { internal } from '../src/assistant/page-preview.ts'
import { vault } from '../src/arcadia/vault.ts'
import { dream } from '../src/arcadia/dream.ts'

function spoken(language: Language, chunks: string[], shown: Language = 'ko') {
  const lines: Line[] = []
  const voice = speech(language, shown, (line) => lines.push(line))
  for (const c of chunks) voice.push(c)
  voice.flush()
  return lines
}

test('everyday commands run, and only what leaves the PC or cannot be undone asks', () => {
  for (const command of [
    'git status && git diff',
    'git commit -m "push 버튼 고치기"',
    'npm install',
    'npm test',
    'node --test',
    'rm -rf dist node_modules',
    'curl -s https://example.com/docs',
    'curl -X POST http://localhost:3000/api -d "{}"',
    'python3 build.py',
    'gh pr view 3',
    'gh issue list',
    'grep -rn "deploy" src',
    'mkdir -p a/b',
    'docker build .',
    'git checkout -b feature',
    'vercel dev',
    'kubectl get pods',
    'ls ~/work',
    'npm run format'
  ])
    assert.equal(irreversible(command), undefined, command)
  for (const command of [
    'git push',
    'git add -A && git commit -m x && git push --force origin main',
    'cd . && git -C . push https://x',
    'gh pr create --fill',
    'npm publish',
    'docker push a/b',
    'vercel --prod',
    'vercel deploy',
    'wrangler deploy',
    'terraform apply -auto-approve',
    'kubectl delete pod a',
    'ssh host ls',
    'scp a b:c',
    'curl -X POST https://api.example.com -d @a',
    'curl --data x https://example.com',
    'rm -rf /',
    'rm -rf ~/work',
    'rm -r ../other',
    'rm -rf .',
    'git reset --hard HEAD~1',
    'git clean -fd',
    'sudo apt install x',
    'aws s3 cp a s3://b',
    'Invoke-RestMethod -Uri https://x.test -Method Post'
  ])
    assert.ok(irreversible(command), command)
})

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

test('memory is found again, corrected without loss, and improved overnight', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'aibo-vault-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const memory = vault(root, { workspaceId: 'w', userId: 'u' })
  const project = { id: 'p1', name: '달맞이' }
  await memory.save(
    {
      title: '저장소는 SQLite',
      kind: 'decision',
      body: '혼자 쓰니 서버 없이 SQLite로 정함. [[배포 방식]]'
    },
    project
  )
  await memory.save({ title: '배포 방식', kind: 'decision', body: '설치 파일로 나눠 줌.' }, project)
  await memory.save(
    { title: '답은 짧게', kind: 'preference', body: '긴 설명보다 결론부터.', everywhere: true },
    project
  )
  assert.equal(
    await memory.save({ title: '키', kind: 'fact', body: 'api_key: abcdef123456' }, project),
    undefined
  )
  const found = await memory.recall('데이터베이스를 SQLite로 결정했던 이유가 뭐였지', 'p1')
  assert.deepEqual(
    found.map((m) => m.title),
    ['저장소는 SQLite', '배포 방식']
  )
  assert.deepEqual((await memory.recall('SQLite', 'other')).length, 0)
  assert.match(await memory.brief('other'), /답은 짧게/)
  assert.doesNotMatch(await memory.brief('other'), /SQLite/)

  await memory.journal('2026-12-21', '## 10:00 달맞이\n- 부탁: 표 말고 글로 써 줘')
  let asked = ''
  const result = await dream(memory, '2026-12-22', [project], async (prompt) => {
    asked = prompt
    return JSON.stringify({
      digest: '표 대신 글을 쓰기로 했어요.',
      changes: [
        {
          op: 'save',
          title: '표보다 글',
          kind: 'lesson',
          body: '비교도 문장으로 쓴다. [[답은 짧게]]',
          project: '달맞이',
          because: '정정함'
        },
        { op: 'archive', title: '배포 방식', because: '더 안 씀' }
      ],
      question: {
        text: '앞으로 표를 쓰지 않을까요?',
        title: '표 쓰지 않기',
        body: '표를 쓰지 않는다.',
        project: null
      }
    })
  })
  assert.match(asked, /표 말고 글로/)
  assert.equal(result?.changes.length, 2)
  assert.equal(result?.question?.status, 'pending')
  assert.deepEqual((await memory.list()).map((m) => m.title).sort(), [
    '답은 짧게',
    '저장소는 SQLite',
    '표보다 글'
  ])
  // Nothing new happened, so the same day is not processed twice.
  assert.equal(await dream(memory, '2026-12-22', [project], async () => assert.fail()), undefined)
  // A broken answer changes nothing.
  assert.equal(await dream(memory, '2026-12-23', [project], async () => '모르겠어요'), undefined)
  assert.equal((await memory.list()).length, 3)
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
