import { describe, expect, it } from 'vitest'
import { approvedKnowledge } from '../knowledge/model'
import { calendarRows, defaultRecords, parseRecords, type AreaRecords, type Note } from './model'
import {
  createNoteTask,
  noteTaskSource,
  noteTaskTickets,
  noteTaskTitle,
  noteTaskVersions,
  resolveNoteTask
} from './note-task'

const approved = {
  title: '자막 검토 기준',
  body: '대사마다 두 줄 이내',
  citation: '제작 회의',
  approvedAt: 100
}
const pending = { title: '미승인 제목', body: '미공개 수정', citation: '' }
const note: Note = { id: 'subtitles', versions: [approved], draft: pending }
const draft: Note = { id: note.id, versions: [], draft: pending }
const fields = { title: '  예고편 검수  ', details: '1편\n2편', due: '2028-02-29' }
const area = (...notes: Note[]): AreaRecords => ({ ...defaultRecords(), notes })

function create(records = area(note)) {
  const source = noteTaskSource(records, note.id)
  const result = createNoteTask(records, source, fields, 'task')
  if (!source || !result.ok) {
    throw new Error('Expected an approved follow-up')
  }
  return { ...result, source }
}

describe('follow-ups for confirmed Arcadia editions', () => {
  it('binds only a unique approval within the supplied area, even during an edit', () => {
    const source = noteTaskSource(area(note), note.id)
    expect(source).toEqual({ noteId: note.id, version: 1, key: approvedKnowledge([note])[0].key })
    expect(noteTaskTitle(area(note), source)).toBe('자막 검토 기준')
    for (const records of [area(), area(draft), area(draft, note), area(note, note)]) {
      expect(noteTaskSource(records, note.id)).toBeUndefined()
      expect(resolveNoteTask(records, source)).toBe('unavailable')
      expect(noteTaskVersions(records, source)).toBeUndefined()
      expect(noteTaskTitle(records, source)).toBe('')
      expect(createNoteTask(records, source, fields, 'task')).toEqual({
        ok: false,
        reason: 'stale'
      })
    }
  })

  it('persists only reviewed fields and the edition key, with one deadline and no shared source', () => {
    const source = {
      id: 'thread',
      title: '비공개 채널',
      quote: '회의록 원문',
      kind: 'channels' as const,
      at: 10
    }
    const directReply = { request: '개인 요청', quote: '개인 답변' }
    const file = { id: 'attachment', title: '원본.pdf' }
    for (const edition of [
      { ...approved, title: source.title, source, file },
      { ...approved, title: directReply.request, directReply },
      { ...approved, citation: 'https://example.org/private-page' }
    ]) {
      const records = area({ ...note, versions: [edition] })
      const pin = noteTaskSource(records, note.id)!
      const input = { ...fields, source, directReply, file, owner: 'bot', status: 'done' }
      const result = createNoteTask(records, { ...pin, ...input }, input, 'task')
      if (!result.ok) {
        throw new Error('Expected reviewed fields to be accepted')
      }
      expect(records.tickets).toEqual([])
      expect(result.ticket).toEqual({
        id: 'task',
        title: '예고편 검수',
        details: '1편\n2편',
        due: '2028-02-29',
        owner: '',
        status: 'todo',
        comments: [],
        fromNote: pin
      })
      expect(noteTaskTitle(records, pin)).toBe(
        edition.title === approved.title ? approved.title : ''
      )
      const restored = parseRecords(JSON.parse(JSON.stringify(result.records)))
      expect(restored?.tickets).toEqual([result.ticket])
      expect(restored?.appointments).toEqual([])
      expect(calendarRows(result.records)).toMatchObject([
        { kind: 'tickets', id: 'task', date: '2028-02-29', title: '예고편 검수' }
      ])
    }
  })

  it('preserves an old reference for reading but requires a fresh review before creating', () => {
    const { source, records, ticket } = create()
    const replacement = { ...approved, title: '수정된 자막 기준', approvedAt: 200 }
    const next = { ...records, notes: [{ id: note.id, versions: [approved, replacement] }] }
    expect(resolveNoteTask(records, source)).toBe('current')
    expect(resolveNoteTask(next, source)).toBe('previous')
    expect(noteTaskTitle(next, source)).toBe('자막 검토 기준')
    expect(noteTaskTickets(next, note.id)).toEqual([ticket])
    expect(createNoteTask(next, source, fields, 'next')).toEqual({ ok: false, reason: 'stale' })
    const latest = noteTaskSource(next, note.id)
    expect(latest?.version).toBe(2)
    expect(createNoteTask(next, latest, fields, 'next').ok).toBe(true)
    const changed = {
      ...records,
      notes: [{ ...note, versions: [{ ...approved, body: '바뀐 내용' }] }]
    }
    expect(resolveNoteTask(changed, source)).toBe('unavailable')
    expect(noteTaskTickets(changed, note.id)).toEqual([])
    expect(createNoteTask(changed, source, fields, 'new-id')).toEqual({
      ok: false,
      reason: 'stale'
    })
  })

  it('keeps the linked approval separate from the latest after a round trip', () => {
    const { records, source } = create()
    const first = { noteId: 'subtitles', version: 1, title: '자막 검토 기준' }
    expect(noteTaskVersions(records, source)).toEqual({
      linked: first,
      previous: false,
      latest: undefined
    })
    const revised = {
      ...note,
      versions: [
        approved,
        { ...approved, title: '두 번째 기준', approvedAt: 200 },
        { ...approved, title: '새 검토 기준', approvedAt: 300 }
      ]
    }
    const restored = parseRecords(JSON.parse(JSON.stringify({ ...records, notes: [revised] })))!
    const ticket = restored.tickets[0]
    expect(noteTaskVersions(restored, ticket.fromNote)).toEqual({
      linked: first,
      previous: true,
      latest: { noteId: 'subtitles', version: 3, title: '새 검토 기준' }
    })
    expect(ticket.fromNote).toEqual(source)
    const changed = [{ ...approved, body: '다른 판' }, ...revised.versions.slice(1)]
    expect(noteTaskVersions(area({ ...revised, versions: changed }), source)).toBeUndefined()
  })

  it('does not expose a private reply or draft title in the latest approval shortcut', () => {
    const { source } = create()
    const directReply = { request: '비공개 요청', quote: '비공개 답변' }
    const latest = { ...approved, title: directReply.quote, directReply, approvedAt: 200 }
    const revised = area({ ...note, versions: [approved, latest] })
    expect(noteTaskVersions(revised, source)?.latest).toEqual({
      noteId: 'subtitles',
      version: 2,
      title: ''
    })
  })

  it('does not redirect an ambiguous ticket, a mismatched key, or a forged version', () => {
    const { records, ticket, source } = create()
    const other = { ...note, id: 'other' }
    const current = { ...records, notes: [other, note] }
    const alternate = noteTaskSource(current, other.id)!
    for (const pin of [
      { ...source, noteId: other.id },
      { ...source, key: alternate.key },
      { ...source, version: 2 },
      { ...source, key: 'broken' }
    ]) {
      expect(resolveNoteTask(current, pin)).toBe('unavailable')
      expect(noteTaskVersions(current, pin)).toBeUndefined()
      expect(createNoteTask(current, pin, fields, 'new-id')).toEqual({ ok: false, reason: 'stale' })
      const wrong = { ...ticket, id: 'wrong', fromNote: pin }
      for (const tickets of [
        [ticket, wrong],
        [wrong, ticket]
      ]) {
        expect(noteTaskTickets({ ...current, tickets }, note.id)).toEqual([ticket])
      }
    }
    const ambiguous = { ...records, tickets: [ticket, { ...ticket, fromNote: undefined }] }
    expect(noteTaskTickets(ambiguous, note.id)).toEqual([])
  })

  it('rejects duplicate submissions without overwriting a task or blocking different work', () => {
    const { source, records, ticket } = create()
    const duplicate = { ...fields, title: '예고편   검수', details: '1편\r\n2편 ' }
    const newFields = { ...fields, details: '3편', due: '' }
    expect(createNoteTask(records, source, duplicate, 'other')).toEqual({
      ok: false,
      reason: 'duplicate'
    })
    expect(createNoteTask(records, source, newFields, 'task')).toEqual({
      ok: false,
      reason: 'duplicate'
    })
    const result = createNoteTask(records, source, newFields, 'second')
    if (!result.ok) {
      throw new Error('Expected a distinct task')
    }
    expect(records.tickets).toEqual([ticket])
    expect(result.ticket.due).toBeUndefined()
    expect(noteTaskTickets(result.records, note.id)).toEqual([result.ticket, ticket])
    expect(calendarRows(result.records)).toHaveLength(1)
  })

  it('rejects invalid manual input instead of inferring fields from the edition', () => {
    const records = area(note)
    const source = noteTaskSource(records, note.id)
    for (const input of [
      { ...fields, title: '  ' },
      { ...fields, title: '가'.repeat(301) },
      { ...fields, due: '2027-02-29' },
      { ...fields, due: '2026-12-01T10:00Z' }
    ]) {
      expect(createNoteTask(records, source, input, 'task')).toEqual({
        ok: false,
        reason: 'invalid'
      })
    }
    expect(
      createNoteTask(records, source, { title: '수동 입력', details: '' }, 'task')
    ).toMatchObject({
      ok: true,
      ticket: { title: '수동 입력', details: '' }
    })
  })
})
