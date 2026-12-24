import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { speak, type Language } from '@aibo/words'
import '@aibo/words/all'
import { momentOf, whenOf, type ScheduledTask } from '../src/scheduled.ts'

// A Thursday, at noon.
const now = new Date(2026, 11, 24, 12)
const next = new Date(2026, 11, 28, 9).toISOString()
const when = (cron: string, more: Partial<ScheduledTask> = {}) =>
  whenOf({ cron, once: false, next, ...more } as ScheduledTask)
function spoken(t: TestContext, which: Language) {
  speak(which)
  t.after(() => speak('ko'))
}

test('a set time is said the way people say it', (t) => {
  spoken(t, 'ko')
  t.mock.timers.enable({ apis: ['Date'], now })
  for (const [cron, words] of [
    ['0 9 * * *', '매일 오전 9:00'],
    ['30 18 * * 1-5', '평일 오후 6:30'],
    ['0 10 * * 0,6', '주말 오전 10:00'],
    ['0 10 * * 6,7', '주말 오전 10:00'],
    ['0 9 * * 1', '매주 월요일 오전 9:00'],
    ['0 9 * * 1,3,5', '매주 월, 수, 금 오전 9:00'],
    ['0 9 * * 0-6', '매일 오전 9:00'],
    ['0 9,18 * * *', '매일 오전 9:00, 오후 6:00'],
    ['0 9 1 * *', '매달 1일 오전 9:00'],
    ['0 9 1,15 * *', '매달 1, 15일 오전 9:00'],
    ['0 9 1 3 *', '매년 3월 1일 오전 9:00'],
    ['30 * * * *', '매시간'],
    ['0 */3 * * *', '3시간마다'],
    ['0 * * * 1-5', '평일 매시간'],
    ['0 9-18 * * 1-5', '평일 오전 9:00부터 오후 6:00까지 매시간'],
    // Nobody would say these, so the next time stands for them.
    ['0 9 L * *', '다음 12월 28일 (월) 오전 9:00'],
    ['0 9 1 * 1', '다음 12월 28일 (월) 오전 9:00'],
    ['0 9 * * 5#2', '다음 12월 28일 (월) 오전 9:00']
  ] as const)
    assert.equal(when(cron), words, cron)
  assert.equal(when('0 9 L * *', { next: null }), '정해 둔 때마다')
  assert.equal(when('0 9 28 12 *', { once: true }), '12월 28일 (월) 오전 9:00')
  assert.equal(momentOf(new Date(2026, 11, 24, 15).toISOString()), '오늘 오후 3:00')
  assert.equal(momentOf(new Date(2026, 11, 25, 0, 5).toISOString()), '내일 오전 12:05')
  assert.equal(momentOf(new Date(2026, 11, 23, 23, 59).toISOString()), '어제 오후 11:59')
  assert.match(momentOf(new Date(2027, 0, 8, 9).toISOString()), /^2027년 1월 8일/)
})

test('the other languages have an order of their own', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now })
  for (const [which, weekdays, hours, day] of [
    ['en', 'Weekdays 9:00 AM', 'Every 3 hours', 'Tomorrow 9:00 AM'],
    ['ja', '平日 9:00', '3時間ごと', '明日 9:00'],
    ['zh', '工作日 9:00', '每3小时', '明天 9:00']
  ] as const) {
    spoken(t, which)
    assert.equal(when('0 9 * * 1-5').replace(/\s/g, ' '), weekdays)
    assert.equal(when('0 */3 * * *'), hours)
    assert.equal(momentOf(new Date(2026, 11, 25, 9).toISOString()).replace(/\s/g, ' '), day)
  }
  spoken(t, 'en')
  const soon = { next: new Date(2026, 11, 25, 9).toISOString() }
  assert.equal(when('0 9 L * *', soon).replace(/\s/g, ' '), 'Next tomorrow 9:00 AM')
})
