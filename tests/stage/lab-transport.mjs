import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { spawn } from 'node:child_process'
import { once } from 'node:events'

// A new, short-lived TCP tunnel per connection keeps Chromium, Node and Orca on
// host loopback while the entire HTTP/WS session crosses both real lab TUNs.
export async function throughLab(label, ip) {
  assert.match(label, /^aibo-check-[a-f0-9]{10}$/)
  assert.match(ip, /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/)
  let count = 0
  const peers = new Set()
  const relay = createServer((socket) => {
    count++
    const pipe = spawn('docker', ['exec', '-i', label + '-client', 'nc', '-w', '120', ip, '4310'], {
      stdio: ['pipe', 'pipe', 'ignore'],
      detached: true
    })
    peers.add(socket)
    const stop = () => socket.destroy()
    pipe.on('error', stop)
    pipe.stdin.on('error', stop)
    pipe.stdout.on('error', stop)
    pipe.on('close', stop)
    socket.on('error', stop)
    socket.once('close', () => {
      peers.delete(socket)
      pipe.stdin.end()
    })
    socket.pipe(pipe.stdin)
    pipe.stdout.pipe(socket)
  })
  relay.listen(0, '127.0.0.1')
  await once(relay, 'listening')
  return {
    address: 'http://127.0.0.1:' + relay.address().port,
    close() {
      relay.close()
      for (const socket of peers) socket.destroy()
      console.log('Connections forwarded over Tailscale:', count)
    }
  }
}
