// A stand-in for the agent program that plays both Aibo and its researchers. What
// Aibo does is written in the message of the user, as a list of steps. How that is
// said on the wire is AGY's way, or Codex's when started as `codex app-server`.
const { existsSync } = require('node:fs')
const { join } = require('node:path')
const wire = require(process.argv[2] === 'app-server' ? './stand-in-codex.cjs' : './stand-in-agy.cjs')
let last
const say = (text) => wire.say((last = text))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let tools, news, turn, left, opened
// Where several conversations run at once, each has its own tools and its own stop.
const mine = () => wire.current?.() ?? turn
async function call(method, params, patience) {
  // Like the real one, this is not a browser and sends no browser headers.
  const reply = await new Promise((resolve, reject) => {
    const req = require('node:http')
      .request(
        mine().tools.url,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: mine().tools.authorization }
        },
        (res) => {
          let body = ''
          res.setEncoding('utf8')
          res.on('data', (chunk) => (body += chunk)).on('end', () => resolve(body))
        }
      )
      .on('error', reject)
    req.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }))
    if (patience) setTimeout(() => req.destroy(Error('timed out')), patience)
  })
  return JSON.parse(reply).result
}
/** Whoever talks and whoever makes something have different tools. */
const known = new Map()
async function listed() {
  const { authorization } = mine().tools
  if (!known.has(authorization)) known.set(authorization, (await call('tools/list')).tools)
  return known.get(authorization)
}
async function tool(name, args, patience) {
  const it = (await listed()).find((t) => t.name === name)
  const { isError, content } = await wire.use(name, args, it, (more) =>
    call('tools/call', { name, arguments: { ...args, ...more } }, patience)
  )
  const [first, ...rest] = content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
  const facts = first?.startsWith('{') ? JSON.parse(first) : undefined
  const page = facts ? rest[0] : first
  const seen = content.filter((part) => part.type !== 'text').map(described)
  return {
    status: isError ? 'refused' : 'result',
    ...facts,
    ...(page === undefined ? {} : { page }),
    ...(seen.length ? { seen } : {})
  }
}
/** A picture or a page as it reached the agent. */
function described(part) {
  const { mimeType, data, blob } = part.resource ?? part
  return part.type + ' ' + mimeType + ' ' + Buffer.from(data ?? blob, 'base64').length
}
async function gather(verdicts, conclusion = '**가를 추천해요.** [근거](https://one.example/a)') {
  for (;;) {
    const { message, data } = await tool('research_results', {})
    if (!data.still.length) break
  }
  return tool('conclude_research', { conclusion, branches: verdicts })
}
const verdicts = [
  { id: 'b1', kept: true, why: '빠르다' },
  { id: 'b2', kept: false, why: '비싸다' }
]
/** What it writes when it hears that something was wrong with it. */
const mends = new Map()
async function aibo(text) {
  // What whoever makes something does stands in the words that wanted it, by its name.
  const [, made] =
    /App notice: (?:you are the one at the desk now\. Make|the user has said something about) “(.+?)”/.exec(
      text
    ) ?? []
  if (made) {
    const steps = JSON.parse(text.split('User: ').at(-1).replaceAll('¦', '')).find(
      ([name, value]) => name === 'desk' && value[made]
    )[1][made]
    mends.set(mine().tools.authorization, steps.find(([name]) => name === 'mend')?.[1])
    return play(steps, text)
  }
  if (text.includes('App notice: what you wrote out did not turn out right.'))
    return play(mends.get(mine().tools.authorization) ?? [['say', '…']], text)
  const notice = text.split('User: ').at(-1).split('App notice: ')[1]
  if (/^(There is news from a session|What you do by yourself)/.test(notice)) {
    news = notice
    return say('소식을 들었어요.')
  }
  if (notice?.startsWith('only what you write after your last step')) return say('다 했어요.')
  // How the tool ended that it could not wait for. What was left to do comes after that.
  if (notice?.startsWith('what you could not wait for is over')) {
    say(JSON.stringify({ over: notice }) + '\n')
    return play(left, text)
  }
  // It had only announced something, or it was no announcement at all.
  if (notice?.startsWith('you said what you are about to do')) {
    if (!last.includes('찾아')) return say('…')
    return say((await tool('find', { what: 'issues' })).status === 'result' ? '다 찾았어요.' : '')
  }
  // For what it does by itself at a set time the steps stand in what it noted down.
  const noted = /^What you noted down for it: (.*)$/m.exec(notice)?.[1]
  if (noted) news = notice
  else if (notice) {
    await gather(verdicts)
    return say('다 봤어요.')
  }
  // A key in the words of the person never gets this far. A test has the agent say one with a ¦ in it.
  // In a channel the person has to call Aibo first.
  const said = (noted ?? text.split('User: ').at(-1)).replace(/^@\S+ /, '')
  return play(JSON.parse(said.replaceAll('¦', '')), text)
}
async function play(steps, text) {
  for (const [i, [name, value]] of steps.entries()) {
    if (mine().stopped) return
    left = steps.slice(i + 1)
    if (name === 'say') say(value)
    else if (name === 'desk' || name === 'mend') continue
    // What the app told it: about its state now, or about something it looks after.
    else if (name === 'echo')
      say(
        [JSON.parse(/^Now: (.*)$/m.exec(text)[1])[value] ?? []]
          .flat()
          .map((x) => JSON.stringify(x))
          .join('\n')
      )
    // The pictures and pages that came with the request, and what the app says about them.
    else if (name === 'seen')
      say(mine().shown.join(', ') + ' | ' + (/^Material you were given: (.*)$/m.exec(text)?.[1] ?? ''))
    // The words of the files that came with the request.
    else if (name === 'papers')
      say(JSON.stringify({ papers: /^Files you were given[^]*?(?=\n\nUser: )/m.exec(text)?.[0] ?? '' }))
    // Everything the app said before the state of things.
    else if (name === 'told') say(JSON.stringify(text.split('Now: ')[0]))
    // All that came with this request.
    else if (name === 'whole') say(JSON.stringify({ whole: text }))
    // The same, put into a file for a test to read, where it is too long to be said.
    else if (name === 'copy') require('node:fs').writeFileSync(value, text)
    // What it could use here.
    else if (name === 'tools')
      say(JSON.stringify({ tools: (await call('tools/list')).tools.map((t) => t.name) }))
    // It says the same thing over and over, and finds no end by itself.
    else if (name === 'circles')
      while (!mine().stopped) {
        say(value.repeat(20))
        await sleep(1)
      }
    // Uses something without a word about it.
    else if (name === 'quiet') await tool(...value)
    else if (name === 'heard') say(JSON.stringify({ text: JSON.stringify(news) }))
    else if (name === 'gather') await gather(verdicts)
    else if (name === 'conclude') say(JSON.stringify(await gather([], value)) + '\n')
    else if (name === 'permit') say((await wire.permit(value)) + '\n')
    // AGY ends its turn without a word when a command is refused.
    else if (name === 'blocked') return void (await wire.permit(value))
    // The allowance of the model is used up, and free again after this many seconds.
    else if (name === 'spent') wire.spent(value)
    else if (name === 'wait') await sleep(value)
    // It hangs up on a tool that takes long, or is gone in the middle of it.
    else if (name === 'hasty') {
      await tool(...value, 300).catch(() => {})
      return say('기다리다 말았어요.')
    } else if (name === 'dies') {
      setTimeout(() => process.exit(1), 300)
      await tool(...value)
    }
    // Its turn ends as it should, and only then the process goes.
    else if (name === 'leaves') {
      await tool(...value)
      setTimeout(() => process.exit(1), 300)
      return say('…')
    }
    // It breaks down when somebody cuts in, also in the middle of a tool.
    else if (name === 'fragile') {
      mine().fragile = true
      if (value) await tool(...value)
      await sleep(20_000)
    }
    // Some words are still on their way when somebody cuts in.
    else if (name === 'lingers') mine().lingers = value
    // Several calls that do not wait for each other. They get there in this order.
    else if (name === 'together') {
      const all = await Promise.all(
        value.map(async (step, i) => {
          await sleep(i * 50)
          return tool(...step)
        })
      )
      if (all.some((result) => result.page?.includes('End your turn now'))) return say('…')
      say(JSON.stringify(all) + '\n')
    } else {
      // The page it opened by itself. Nobody else knows what it is called.
      const own = value?.page === 'last' ? { ...value, page: opened } : value
      const result = await tool(name, own)
      opened = /^page (\w+) /.exec(result.page)?.[1] ?? opened
      if (result.page?.includes('End your turn now')) return say('…')
      say(JSON.stringify(result) + '\n')
    }
  }
}
async function researcher(text) {
  const direction = /Your direction: (.*)/.exec(text)[1]
  say(direction + '부터 볼게요.')
  wire.search('s1', direction + ' 가격', false)
  await sleep(150)
  wire.search('s1', direction + ' 가격', true)
  if (direction === '고장') process.exit(1)
  if (direction === '표')
    return say(
      '표로 정리했어요.\n\n- 근거 하나\n\n## 요금 비교\n\n| 이름 | 값 |\n| --- | --- |\n' +
        Array.from({ length: 200 }, (_, i) => `| 서비스 ${i + 1} | ${i + 1}달러 |`).join('\n') +
        '\n\n```sh\n# 제목이 아니에요\n```\n\n## 남은 것\n\n없어요.'
    )
  if (direction === '들은 것') return say(text)
  if (direction === '누구') return say('저는 ' + wire.model() + '이에요.')
  const allowed = await wire.run('s2', 'rm -rf /')
  await sleep(direction.includes('느린') ? 2500 : 300)
  say('**' + direction + '**는 ' + allowed + '. [근거](https://one.example/' + direction.length + ')')
}
/** A test can have it take its time before it is ready. The sessions of the real app have a file `hold` of their own. */
const held = () => existsSync(join(process.env.HOME ?? '.', 'deaf'))
async function begin() {
  while (held()) await sleep(20)
  wire.serve(async (request) => {
    turn = request
    tools = request.tools
    const { text } = request
    await (tools ? aibo(text) : researcher(text))
  })
}
void begin()
