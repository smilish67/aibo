// A stand-in for an agent's terminal interface, installed under a real agent's name.
// It asks, reports and remembers its conversation the way Claude Code does.
// While $HOME/hold exists it goes on working. A request in the file $HOME/ask is
// answered with a question for the person.
const { appendFileSync, existsSync, mkdirSync, writeFileSync } = require('node:fs')
const { basename, join } = require('node:path')

const home = process.env.HOME
const name = basename(process.argv[1])
const args = process.argv.slice(2)
if (!process.stdin.isTTY) process.exit(1)
const id = args[args.indexOf(args.includes('--resume') ? '--resume' : '--session-id') + 1]
const b64 = (text) => Buffer.from(text).toString('base64')
const say = (text) => process.stdout.write(text.replaceAll('\n', '\r\n'))
function report(state, more = {}) {
  let line = 'state=' + state + ':app=claude-code'
  for (const [k, v] of Object.entries(more)) line += ':' + k + '=' + (k === 'kind' ? v : b64(v))
  process.stdout.write('\x1b]7501;' + line + '\x1b\\')
}
const trusted = join(home, 'trusted-' + name)
let mode = 'probe'
let buffer = ''

process.stdin.setRawMode(true)
process.stdin.setEncoding('utf8')
process.stdin.resume()
process.stdout.write('\x1b]7501;?\x1b\\')

function ready() {
  mode = 'ready'
  say('\x1b[?2004h\x1b[2m' + name + '\x1b[0m\n')
  if (args.includes('--resume')) say('지난 대화 ' + id + '\n')
  say('\n> ')
  report('idle')
}
function request(text) {
  const topic = text.split('\n')[0]
  mkdirSync(join(home, '.claude'), { recursive: true })
  appendFileSync(
    join(home, '.claude', 'history.jsonl'),
    JSON.stringify({ display: text, timestamp: Date.now(), project: process.cwd(), sessionId: id }) +
      '\n'
  )
  say(topic + '\n\n')
  report('working', { title: topic })
  mode = 'working'
  const turn = setInterval(() => {
    say('\x1b[38;5;147m●\x1b[0m 파일을 읽고 있어요\n')
    if (existsSync(join(home, 'hold'))) return
    clearInterval(turn)
    if (existsSync(join(home, 'ask'))) {
      mode = 'ask'
      say('\n지워도 될까요? (y/n) ')
      return report('blocked', { kind: 'permission', title: topic, msg: '파일 하나를 지우려고 해요.' })
    }
    finish(topic)
  }, 250)
}
function finish(topic) {
  mode = 'ready'
  say('\n\x1b[1m' + topic + '\x1b[0m 끝났어요.\n\n> ')
  report('done', { title: topic, msg: '다 했어요. 고친 파일은 둘이에요.' })
}
process.stdin.on('data', (data) => {
  buffer += data
  if (mode === 'probe' && buffer.includes('kinds=permission')) {
    buffer = ''
    if (existsSync(trusted)) return ready()
    mode = 'trust'
    say('이 폴더를 믿나요?\n\n  1. 네\n  2. 아니요\n')
    report('blocked', { kind: 'permission', msg: '이 폴더를 믿는지 물어요.' })
  } else if (mode === 'trust' && buffer.includes('\r')) {
    buffer = ''
    writeFileSync(trusted, '')
    ready()
  } else if (mode === 'ask' && /[yn]/.test(buffer)) {
    buffer = ''
    say('y\n')
    finish('정리')
  } else if (mode === 'ready') {
    if (buffer.includes('\x04') || buffer.includes('\x03')) return leave()
    if (!buffer.endsWith('\r')) return
    const text = buffer.replace(/\x1b\[20[01]~/g, '').trim()
    buffer = ''
    if (text) request(text)
  }
})
function leave() {
  report('clear')
  setTimeout(() => process.exit(0), 40)
}
process.on('SIGHUP', leave)
