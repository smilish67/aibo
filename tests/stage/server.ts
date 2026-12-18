// For the isolated renderer probe only. Never included in a release image.
import { fixture } from '../../apps/core/test/fixture.ts'
import { installCharacters } from '../../apps/core/src/characters/index.ts'
import type { TestContext } from 'node:test'
const { app, base, w } = await fixture(
  { after: () => {} } as unknown as TestContext,
  [installCharacters],
  '/data'
)
const handle = process.env.TEST_CHARACTER ?? 'amadeus'
const info = await app.inject({ url: base + '/characters', method: 'POST', payload: { handle } })
if (info.statusCode !== 200) throw Error('No valid test mount: ' + info.body)
const result = await app.inject({
  url: base + '/characters/' + encodeURIComponent(handle) + '/activate',
  method: 'POST'
})
if (!result.json().active) throw Error('Failed to activate mount')
await app.listen({ host: '0.0.0.0', port: 4510 })
console.log('workspace', w)
