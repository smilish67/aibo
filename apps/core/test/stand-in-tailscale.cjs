// A stand-in for the Tailscale program: one PC, one phone, and other entries of the owner that
// nobody may touch. What is served is kept in a file next to it.
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const file = join(__dirname, 'serve.json')
const state = JSON.parse(readFileSync(file, 'utf8'))
const args = process.argv.slice(2)
const print = (value) => process.stdout.write(JSON.stringify(value))
if (state.off) {
  if (args[0] === 'status') print({ BackendState: 'Stopped' })
  else process.exit(1)
} else if (args[0] === 'status')
  print({
    BackendState: 'Running',
    CertDomains: state.plain ? null : [state.host],
    Self: { DNSName: state.host + '.', UserID: 7, OS: 'windows' },
    User: { 7: { LoginName: state.login }, 8: { LoginName: 'other@example.com' } },
    Peer: { a: { OS: 'iOS', DNSName: 'phone.' }, b: { OS: 'linux' } }
  })
else if (args[1] === 'status') print(state.serve)
else {
  const port = args.find((a) => a.startsWith('--https=')).slice(8)
  const name = state.host + ':' + port
  if (args.at(-1) === 'off') {
    delete state.serve.TCP[port]
    delete state.serve.Web[name]
  } else {
    if (!args.includes('--bg') || !args.includes('--yes')) process.exit(2)
    state.serve.TCP[port] = { HTTPS: true }
    state.serve.Web[name] = { Handlers: { '/': { Proxy: args.at(-1) } } }
  }
  writeFileSync(file, JSON.stringify(state))
}
