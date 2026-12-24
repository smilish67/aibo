import assert from 'node:assert/strict'
import { test } from 'node:test'
import '@aibo/words/all'
import { dayMarks } from '../src/days.ts'

const at = (day: number, hour = 9) => new Date(2026, 11, day, hour).toISOString()

test('every day gets a name above its first line, unless all of it is from today', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 24, 21) })
  assert.deepEqual(dayMarks([at(24), at(24, 20)]), [undefined, undefined])
  assert.deepEqual(dayMarks([at(22), at(22, 23), at(23, 0), at(24, 0), at(24, 20)]), [
    '12월 22일 (화)',
    undefined,
    '어제',
    '오늘',
    undefined
  ])
  // Nobody knows when the lines of earlier versions were said.
  assert.deepEqual(dayMarks([undefined, at(23), undefined, at(23, 22)]), [
    undefined,
    '어제',
    undefined,
    undefined
  ])
  assert.deepEqual(dayMarks([]), [])
})
