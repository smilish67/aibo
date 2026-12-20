import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ReplyReceipts } from '../../../packages/client/src/replies.ts'

test('Both transports, missing IDs, repeated words, same-ID redelivery and simultaneous scopes', () => {
  const receipts = new ReplyReceipts()
  const outgoing = { id: 'turn-1', text: '완료' }
  const echo = { requestId: 'turn-1', text: outgoing.text }
  const first = receipts.receive('A', 'http', outgoing)
  const second = receipts.receive('A', 'ws', { ...echo, requestId: 'turn-2' })
  assert.ok(!first.duplicate && !second.duplicate)
  assert.equal(receipts.receive('A', 'ws', echo).line, first.line)
  assert.ok(receipts.receive('A', 'ws', echo).duplicate)
  assert.equal(receipts.receive('A', 'http', { ...outgoing, id: 'turn-2' }).line, second.line)
  assert.equal(receipts.receive('B', 'ws', echo).duplicate, false)
  const legacy = receipts.receive('A', 'ws', { text: outgoing.text })
  assert.equal(legacy.duplicate, false)
  assert.equal(receipts.receive('A', 'http', { ...outgoing, id: 'turn-3' }).line, legacy.line)
  const old = receipts.receive('B', 'http', { ...outgoing, id: 'turn-4' })
  assert.equal(receipts.receive('B', 'ws', { text: outgoing.text }).line, old.line)
  assert.equal(receipts.receive('B', 'ws', { text: outgoing.text }).duplicate, false)
})
