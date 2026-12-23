// The Python of an installed voice, without its models. What it does shows in files beside it:
// `loaded` lets it finish loading, `busy` keeps it at it, and with `broken` it never gets there.
const { appendFileSync, existsSync } = require('node:fs')
const folder = process.argv[process.argv.indexOf('--engine') + 1] + '/'
const until = async (done) => {
  while (!done()) await new Promise((next) => setTimeout(next, 10))
}
const there = (name) => existsSync(folder + name)

/** A short, quiet tone. */
function wav() {
  const rate = 16000
  const pcm = Buffer.alloc(rate * 0.3 * 2)
  for (let i = 0; i < pcm.length / 2; i++)
    pcm.writeInt16LE(Math.round(900 * Math.sin((i / rate) * 440 * 2 * Math.PI)), i * 2)
  const head = Buffer.alloc(44)
  head.write('RIFF')
  head.writeUInt32LE(36 + pcm.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(rate, 24)
  head.writeUInt32LE(rate * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([head, pcm]).toString('base64')
}

let token = ''
let loaded = false
const server = require('node:http').createServer(async (req, res) => {
  let body = ''
  for await (const part of req) body += part
  const reply = (status, data) => res.writeHead(status).end(JSON.stringify(data) + '\n')
  if (req.headers.authorization !== 'Bearer ' + token) return reply(401, {})
  if (req.url === '/health')
    return reply(200, { ready: true, stt: { ready: true }, tts: { ready: true, loaded } })
  if (req.url === '/prepare') {
    appendFileSync(folder + 'asked', '.')
    if (there('broken')) return reply(503, {})
    await until(() => there('loaded'))
    loaded = true
    await until(() => !there('busy'))
    return reply(200, {})
  }
  const { sessionId } = JSON.parse(body)
  reply(200, { type: 'voice:audio', sessionId, seq: 0, format: 'wav', data: wav() })
})
process.stdin.once('data', (line) => {
  token = String(line).trim()
  server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ port: server.address().port })))
})
process.stdin.on('end', () => process.exit())
