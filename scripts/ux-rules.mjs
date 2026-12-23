import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'

const spec = 'tests/e2e/ux-rules.spec.ts'
const rules = 'docs/UX-RULES.md'
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
assert.equal(
  hash(rules),
  '09c07af2457eecefa33f9ba4b9f0b986cb4fbd8f50dc65904708c75cad829612',
  'The owner-supplied UX rules changed'
)
assert.equal(
  hash(spec),
  'ed7cfe3a60eb617677bb866791e39d132102cdebb81a875da8708c6219065669',
  'The frozen UX assertions changed'
)
const snippet = readFileSync(rules, 'utf8').split('```typescript\n')[1].split('\n```')[0]
assert(
  readFileSync(spec, 'utf8').includes(snippet),
  'The supplied Playwright assertions must be verbatim'
)
// The rules name what is on the screen in Korean, one of the four languages of the app.
execFileSync(process.execPath, ['--import', 'tsx', '--import', '@aibo/words/test/ko', '--test', spec], {
  stdio: 'inherit'
})
