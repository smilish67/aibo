import assert from 'node:assert/strict'

// Inspect the real composer's stream, including progress before the single
// terminal receipt. Never include the request or stream body in diagnostics.
export async function instruction(response, body = response.text()) {
  assert.equal(response.status(), 200)
  assert.match(response.headers()['content-type'], /^application\/x-ndjson\b/)
  const lines = (await body).split('\n')
  assert.equal(lines.pop()?.length, 0)
  const progress = lines.map((line) => JSON.parse(line))
  const last = progress.pop()
  assert.equal(last?.type, 'result')
  assert.ok(progress.every((frame) => frame.type !== 'error' && frame.type !== 'result'))
  assert.equal(last.result.id, response.request().headers()['x-aibo-turn'])
  return { progress, result: last.result }
}
