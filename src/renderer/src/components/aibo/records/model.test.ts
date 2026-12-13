import { channelSource, pendingReviews, sourceUpdates } from './citation'
import { describe, expect, it } from 'vitest'
import {
  advanceRules,
  defaultRecords,
  parseRecords,
  sourceDraft,
  type Channel,
  type Thread,
  promoteDraft,
  recordContext,
  runRule,
  type AreaRecords,
  type Note
} from './model'

describe('area record persistence', () => {
  it('keeps ticket titles outside the calendar-only artifact scope', () => {
    const records: AreaRecords = {
      ...defaultRecords(),
      tickets: [
        {
          id: 'private',
          title: '비공개 티켓',
          due: '2026-12-14',
          status: 'todo',
          details: '',
          owner: '',
          comments: []
        }
      ],
      appointments: [
        {
          id: 'session',
          title: '검토 시간',
          date: '2026-12-14',
          ticketId: 'private',
          details: '내용'
        }
      ]
    }
    expect(recordContext(records).calendar).toEqual([{ id: 'session', title: '검토 시간' }])
  })
  it('only exposes confirmed editions to apps while retaining the cited text of earlier editions', () => {
    const draft = { title: '목소리 B', body: '잡음이 가장 적음', citation: '' }
    const note: Note = { id: 'voice', versions: [], draft }
    expect(promoteDraft(note, 1)).toBe(note)
    const first = promoteDraft({ ...note, draft: { ...draft, citation: '1차 청취표 2행' } }, 1)
    const edited = {
      ...first,
      draft: { title: '목소리 A', body: '마이크 교체', citation: '2차 청취표 1행' }
    }
    const records = { ...defaultRecords(), notes: [edited] }
    expect(recordContext(records).arcadia).toEqual([{ id: 'voice', title: '목소리 B' }])
    const second = promoteDraft(edited, 2)
    const restored = parseRecords(JSON.parse(JSON.stringify({ ...records, notes: [second] })))
    expect(restored?.notes[0].versions).toEqual([
      { title: '목소리 B', body: '잡음이 가장 적음', citation: '1차 청취표 2행', approvedAt: 1 },
      { title: '목소리 A', body: '마이크 교체', citation: '2차 청취표 1행', approvedAt: 2 }
    ])
    expect(restored?.notes[0].draft).toBeUndefined()
    expect(first.versions).toHaveLength(1)
  })
  it('restricts evidence to opted-in source threads and never mutates a confirmed edition', () => {
    const file = { areaId: 'research', id: 'file', title: 'test.wav' }
    const thread: Thread = { id: 'audio', at: 1, text: 'A 7초', file, replies: [] }
    const channel: Channel = { id: 'release', areaIds: [], title: '출시', threads: [thread] }
    const scope = { channels: [channel] }
    const source = channelSource(channel, thread, 2)
    const approved = promoteDraft(sourceDraft(source), 3)
    const records = { ...defaultRecords(), notes: [approved] }
    const watch = { enabled: true, through: 0 }
    const watched = { ...records, notes: [{ ...approved, watch }] }
    const baseline = JSON.stringify(watched)
    const changed = { text: 'A 5초로 변경', at: 4, id: 'new' }
    channel.threads.push({ ...thread, id: 'unrelated', replies: [changed] })
    thread.replies.push(
      { id: 'ack', at: 5, text: '확인하겠습니다' },
      { id: 'same', at: 6, text: 'A 7초', file }
    )
    expect(pendingReviews(watched, scope)).toEqual([])
    thread.replies.push(changed)
    expect(pendingReviews(records, scope)).toEqual([])
    expect(pendingReviews(watched, scope)).toEqual([
      { kind: 'arcadia', id: approved.id, title: '#출시 · A 7초' }
    ])
    const dismissed = { ...watch, through: thread.replies.length }
    expect(sourceUpdates(scope, dismissed, source)).toBeUndefined()
    thread.replies.push(
      { ...changed, id: 'repeat' },
      { id: 'file', text: '파일 첨부', at: 7, file: { ...file, id: 'new-file' } }
    )
    expect(sourceUpdates(scope, dismissed, source)?.added.map((m) => m.id)).toEqual(['file'])
    expect(JSON.stringify(watched)).toBe(baseline)
    expect(approved.versions[0].source?.quote).not.toContain('5초')
  })
  it('runs the scheduled occurrence once per local day across restarts, without replaying missed days or counting manual runs', () => {
    const records: AreaRecords = {
      ...defaultRecords(),
      rules: [
        {
          id: 'recurring',
          title: '장비 점검',
          action: 'create',
          enabled: true,
          from: '2026-12-01',
          until: '2026-12-14',
          repeat: 'weekdays',
          time: '00:05'
        }
      ]
    }
    const before = new Date(2026, 11, 14, 0, 4)
    const after = new Date(2026, 11, 14, 0, 5)
    const manual = runRule(records, records.rules[0], before, true)
    expect(advanceRules(manual, before)).toBe(manual)
    expect(advanceRules(manual, new Date(2026, 11, 13, 22))).toBe(manual)
    const scheduled = advanceRules(manual, after)
    expect(scheduled.tickets.map((t) => t.due)).toEqual(['2026-12-14', '2026-12-14'])
    expect(scheduled.runs.map((run) => run.manual)).toEqual([false, true])
    const restored = parseRecords(JSON.parse(JSON.stringify(scheduled)))
    if (!restored) {
      throw new Error('Could not reload scheduled records')
    }
    expect(advanceRules(restored, after)).toBe(restored)
    expect(advanceRules(restored, new Date(2026, 11, 15, 10))).toBe(restored)
  })
})
