import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { AssistantLink, BoardCard } from '@aibo/protocol'
import { ways } from '../src/agents/session.ts'
import { installAssistant } from '../src/assistant/index.ts'
import type { ResearchMap } from '../src/assistant/research.ts'
import { installCharacters } from '../src/characters/index.ts'
import { installDesk } from '../src/desk/index.ts'
import { binaries, machines } from '../src/desktop/host.ts'
import { installDesktop } from '../src/desktop/index.ts'
import { installWork } from '../src/work/index.ts'
import { fakeAgent } from './fake-agent.ts'
import { live } from './live.ts'

// The person must not notice which agent plays Aibo. The same requests go to each of them.

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)
type Frame = {
  type: string
  id?: string
  title?: string
  result?: { text: string; links?: AssistantLink[] }
}

async function scenes(t: TestContext, agent: 'agy' | 'codex') {
  const root = await mkdtemp(join(tmpdir(), 'aibo-both-'))
  const restore = await fakeAgent(root, agent)
  t.after(async () => {
    restore()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  await machines(true)
  await writeFile(join(root, 'deaf'), '')
  // Never the program that is installed on this PC.
  assert.equal((await binaries('local')).get(agent), join(root, 'bin', agent))
  const { owner, project, base, p, origin } = await live(t, [
    installWork,
    installCharacters,
    installDesk,
    installDesktop,
    installAssistant
  ])
  const { api } = owner
  assert.equal((await api(base + '/desktop')).settings.brain.agent, agent)
  // Where something of theirs would go is told by names they know, not by ids.
  const { provider } = await api(base + '/assistant/read-access')
  assert.equal(provider, agent === 'agy' ? 'AGY · Gemini Neon (High)' : 'Codex · 기본 모델')

  /** One request. Questions are answered as given, and what is to be read may be read. */
  async function ask(steps: [string, unknown][], answer = '', blockIds: string[] = [], after = 0) {
    const res = await fetch(origin + project + '/instructions', {
      method: 'POST',
      headers: {
        cookie: owner.cookie,
        origin,
        accept: 'application/x-ndjson',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        id: randomUUID(),
        projectId: p,
        blockIds,
        prompt: JSON.stringify(steps)
      })
    })
    assert.equal(res.status, 200)
    const asked: string[] = []
    const open = new Set<string>()
    let last: Frame | undefined
    let rest = ''
    const stream = res.body!.pipeThrough(new TextDecoderStream())
    for await (const chunk of stream as unknown as AsyncIterable<string>) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines.filter(Boolean)) {
        last = JSON.parse(line) as Frame
        if (last.type === 'read-access')
          await api(base + '/assistant/read-access/' + last.id, 'POST', { decision: 'allow' })
        if (last.type === 'answered') open.delete(last.id!)
        if (last.type !== 'ask') continue
        asked.push(last.title!)
        open.add(last.id!)
        if (!answer) continue
        await new Promise((r) => setTimeout(r, after))
        await api(base + '/assistant/asks/' + last.id, 'POST', { answer }, 204)
      }
    }
    return { ...last!.result!, asked, open: open.size }
  }
  const issues = async () => JSON.stringify(await api(project + '/issues'))
  const until = async <T>(find: () => Promise<T | undefined | false>): Promise<T> => {
    for (let i = 0; i < 100; i++) {
      const value = await find()
      if (value) return value
      await new Promise((r) => setTimeout(r, 100))
    }
    throw Error('never happened')
  }

  await t.test('what is said before it is ready reaches it with the next words', async () => {
    const said = []
    for (const step of [
      ['say', '하나'],
      ['say', '둘'],
      ['whole', '']
    ] as [string, unknown][]) {
      said.push(ask([step]))
      await new Promise((r) => setTimeout(r, 200))
    }
    assert.deepEqual([(await said[0]).text, (await said[1]).text], ['…', '…'])
    await rm(join(root, 'deaf'))
    const { whole } = JSON.parse((await said[2]).text)
    // Once what it has to know, and every word in its order.
    assert.equal(whole.split('Project: ').length, 2)
    assert.match(whole, /Project: [^]*User: .*하나[^]*went on talking[^]*User: .*둘[^]*User: .*whole/)
  })
  await t.test('small talk', async () => {
    assert.equal((await ask([['say', '안녕하세요.']])).text, '안녕하세요.')
  })
  await t.test('it goes on by itself when it has only said what it is about to do', async () => {
    assert.equal((await ask([['say', '이슈를 찾아볼게요…']])).text, '이슈를 찾아볼게요…\n다 찾았어요.')
    // Dots that promise nothing. And after a step there was no need to tell it.
    assert.equal((await ask([['say', '오늘은 좀 쉬어요…']])).text, '오늘은 좀 쉬어요…')
    const { text } = await ask([
      ['quiet', ['find', { what: 'issues' }]],
      ['say', '찾아 뒀어요…']
    ])
    assert.equal(text, '찾아 뒀어요…')
  })
  await t.test('a tool that writes and one that reads', async () => {
    const made = await ask([['write_issues', { issues: [{ title: '로그인 고치기' }] }]])
    assert.match(made.text, /로그인 고치기/)
    assert.match(await issues(), /로그인 고치기/)
    assert.deepEqual(made.asked, [])
    assert.match((await ask([['find', { words: '로그인' }]])).text, /로그인 고치기/)
  })
  await t.test('a question to the person', async () => {
    const { text, asked } = await ask(
      [['ask', { question: '어느 색이 좋아요?', choices: ['파랑', '초록'] }]],
      '초록'
    )
    assert.deepEqual(asked, ['어느 색이 좋아요?'])
    assert.match(text, /The user answered: 초록/)
  })
  const question = ['ask', { question: '어느 색이 좋아요?', choices: ['파랑', '초록'] }] as [
    string,
    unknown
  ]
  await t.test('L3: they think it over for longer than the agent waits', async (t) => {
    const { waits } = ways[agent]
    if (waits) ways[agent].waits = 200
    t.after(() => (ways[agent].waits = waits))
    const { text, asked } = await ask(
      [question, ['find', { words: '로그인' }], ['say', '끝났어요.']],
      '초록',
      [],
      700
    )
    assert.deepEqual(asked, ['어느 색이 좋아요?'])
    // Only what came of it is said, not that it waited.
    assert.match(text, /^[^…]*The user answered: 초록[^]*로그인 고치기[^]*\n끝났어요\.$/)

    // They would rather talk about something else. It hears that with the next words.
    const first = ask([question, ['say', '끝났어요.']])
    await new Promise((r) => setTimeout(r, 700))
    const { whole } = JSON.parse((await ask([['whole', '']])).text)
    assert.deepEqual([(await first).text, (await first).open], ['…', 0])
    if (waits)
      assert.match(
        whole,
        /could not wait for is over\.\n\nask:\n.*No answer[^]*went on talking[^]*User: /
      )
  })
  await t.test('L3: it hangs up on a question, and hears the answer all the same', async () => {
    const { text } = await ask(
      [
        ['hasty', question],
        ['say', '끝났어요.']
      ],
      '초록',
      [],
      900
    )
    assert.match(text, /^기다리다 말았어요\.\n[^]*The user answered: 초록[^]*\n끝났어요\.$/)
  })
  await t.test('a question of an agent that is gone leaves the screen', async () => {
    const { text, open } = await ask([['dies', question]])
    assert.deepEqual([/^연결이 끊겨서/.test(text), open], [true, 0])
  })
  await t.test('a command that cannot be taken back, and the person says no', async () => {
    const { text, asked } = await ask([['permit', 'git push']], 'no')
    assert.equal(asked.length, 1)
    assert.equal(text.trim(), 'deny')
  })
  await t.test('a picture and a file that were handed over', async () => {
    async function add(name: string, bytes: Buffer) {
      const form = new FormData()
      form.set('file', new File([new Uint8Array(bytes)], name))
      const res = await fetch(origin + project + '/companion-files?requestId=' + randomUUID(), {
        method: 'POST',
        headers: { cookie: owner.cookie, origin },
        body: form
      })
      assert.equal(res.status, 200)
      return ((await res.json()) as BoardCard).id
    }
    const cards = [
      await add('화이트보드.png', png),
      await add('메모.txt', Buffer.from('예산은 350000원이에요.'))
    ]
    const { text } = await ask(
      [
        ['seen', 0],
        ['papers', '']
      ],
      '',
      cards
    )
    assert.match(
      text,
      new RegExp(`^image image/png ${png.length} \\| 화이트보드\\.png \\(attached here\\)`)
    )
    assert.match(text, /예산은 350000원이에요/)
  })
  await t.test('research with its map', async () => {
    const directions = [
      { title: '가', look_for: '가격' },
      { title: '나', look_for: '가격' }
    ]
    const { text } = await ask([
      ['research', { question: '어느 쪽이 나을까', directions }],
      ['gather', 0],
      ['say', '가를 추천해요.']
    ])
    assert.match(text, /가를 추천해요/)
    const cards = (await api(project + '/board')) as BoardCard[]
    const map = cards.find((card) => card.payload.map)!.payload.map as ResearchMap
    assert.equal(map.state, 'done')
    assert.deepEqual(
      map.branches.map((b) => [b.state, b.kept, b.way.map((w) => [w.kind, w.label])]),
      ['가', '나'].map((title, i) => [
        'found',
        !i,
        [
          ['note', title + '부터 볼게요.'],
          ['search', title + ' 가격']
        ]
      ])
    )
    // Nobody let a researcher run a command.
    for (const branch of map.branches) assert.match(branch.found!, /deny/)
  })
  await t.test('stopping in the middle', async () => {
    const work = ask([
      ['write_issues', { issues: [{ title: '멈추기 전' }] }],
      ['wait', 3000],
      ['say', '끝까지 했어요.']
    ])
    await until(async () => (await issues()).includes('멈추기 전'))
    await api(project + '/companion', 'POST', { action: 'stop' })
    assert.doesNotMatch((await work).text, /끝까지/)
    assert.equal((await ask([['say', '네.']])).text, '네.')
  })
  await t.test('the allowance of the model is used up', async () => {
    const { text, links } = await ask([['spent', 10215]])
    // It is free again in 10215 seconds, today or tomorrow.
    assert.match(
      text,
      /^제 모델의 사용 한도를 다 썼어요\. (\d+월 \d+일 )?오[전후] \d+:\d\d에 다시 풀리고, 그전에는 다른 모델로 바꾸면 이어서 할 수 있어요\.$/
    )
    assert.deepEqual(
      links?.map((link) => [link.kind, 'page' in link && link.page]),
      [['settings', 'brain']]
    )
  })
}

for (const agent of ['agy', 'codex'] as const)
  test(
    'the same requests with ' + agent + ' as Aibo',
    { skip: process.platform === 'win32', timeout: 90000 },
    (t) => scenes(t, agent)
  )
