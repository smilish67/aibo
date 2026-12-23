#!/usr/bin/node
// Installed only in the disposable local-tabs home. The sequence belongs
// to one ACP process, so a new session mid-journey cannot resume the script.
const assert = require('node:assert/strict')
const { existsSync } = require('node:fs')
const { createInterface } = require('node:readline')

const modelId = 'gemini-4-neon-high'
const sessionId = 'synthetic'
const web = { name: 'web', args: { address: 1 } }
const open = { calls: [web], finish: 'receipt' }
const steps = [
  'https://model.invalid/notes 열어 줘',
  { calls: [{ name: 'speak', args: { text: '미리보기를 열게요.' } }, web], finish: 'receipt' },
  open, // Reuse the open tab.
  open, // Refuse the query-bearing URL.
  open, // Initial load fails.
  open // Retry the same tab.
]
const turns = new Set()
const send = (packet) => console.log(JSON.stringify({ jsonrpc: '2.0', ...packet }))
if (process.argv[2] === 'models') console.log(modelId + '\tGemini Neon')
else
  createInterface({ input: process.stdin }).on('line', (line) => {
    const { id, method, params } = JSON.parse(line)
    if (method === 'session/new' && !existsSync(process.env.HOME + '/signed-in'))
      return send({ id, error: { code: -32000, message: 'test only' } })
    if (method === 'session/prompt') {
      assert.equal(params.sessionId, sessionId)
      const envelope = params.prompt[0].text
      // Read the protocol nonce from the header only. Never select a response
      // based on the request, or echo any of the user's address to the model.
      const header = envelope.slice(0, envelope.lastIndexOf('\n'))
      const turn = header.split('{"turn":"')[1]?.split('"')[0]
      assert.ok(turn && !turns.has(turn))
      turns.add(turn)
      const { messages } = JSON.parse(envelope.slice(header.length + 1))
      const { request } = JSON.parse(messages.at(-1).content)
      assert.ok(
        request.includes('[URL 1]') && !envelope.includes('localhost') && !envelope.includes('word=')
      )
      const step = steps.shift()
      assert.ok(step)
      const text = typeof step === 'string' ? step : JSON.stringify({ turn, ...step })
      send({
        method: 'session/update',
        params: {
          sessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
        }
      })
    }
    send({
      id,
      result: {
        protocolVersion: 1,
        sessionId,
        models: { availableModels: [{ modelId }] },
        stopReason: 'end_turn'
      }
    })
  })
