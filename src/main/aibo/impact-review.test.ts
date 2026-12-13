import { expect, it } from 'vitest'
import { parseImpactResult } from './impact-review'

it('accepts only a single complete verdict citing an actual reply and carrying no action', () => {
  const verdict = { verdict: 'impact', reason: '배송이 하루 늦어집니다.', reply: 1 }
  const answer = (data: unknown, fields = {}, finish = 'stop') => ({
    choices: [{ finish_reason: finish, message: { content: JSON.stringify(data), ...fields } }]
  })
  expect(parseImpactResult(answer(verdict), 2)).toEqual(verdict)
  for (const response of [
    answer({ ...verdict, reply: 2 }),
    answer({ ...verdict, reply: -1 }),
    answer({ ...verdict, reply: '1' }),
    answer({ ...verdict, verdict: 'ignored' }),
    answer({ ...verdict, reason: ' \t' }),
    answer({ ...verdict, reason: 'x\u202ey' }),
    answer({ ...verdict, reason: 'a'.repeat(401) }),
    answer({ ...verdict, action: 'approve' }),
    answer(verdict, { tool_calls: [{ name: 'save' }] }),
    answer(verdict, {}, 'length'),
    { choices: [{ message: { content: 'not JSON' } }] },
    { choices: [...answer(verdict).choices, ...answer(verdict).choices] }
  ]) {
    expect(() => parseImpactResult(response, 2)).toThrow()
  }
})
