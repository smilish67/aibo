import { expect, it } from 'vitest'
import type { Note } from './model'
import { noteMarkdown } from './note-markdown'

const first = { title: '녹음 품질', body: '타 문서 본문', citation: '타 문서 근거', approvedAt: 10 }
const target = {
  id: 'target-internal',
  versions: [first, { ...first, title: '새 제목', approvedAt: 20 }]
}
const note: Note = {
  id: 'note-internal',
  draft: { title: '초안', body: '초안 본문', citation: '초안 근거' },
  versions: [
    {
      title: '파일럿 녹음',
      body: '회의 원문\n첫 테이크 채택',
      citation: '소음 측정표',
      approvedAt: 30,
      source: {
        id: 'source-internal',
        title: '채널 이름',
        kind: 'channels',
        quote: '회의 원문',
        at: 12
      },
      file: { id: 'file-internal', title: '비공개 녹음.wav' },
      links: [{ noteId: target.id, version: 1 }]
    },
    { ...first, title: '다음 판', approvedAt: 40 }
  ]
}

it('exports only the selected approval and links its exact target without expanding private sources', () => {
  const twin = { ...target, id: 'twin-internal' }
  const notes = [note, target, twin]
  const md = noteMarkdown(notes, note.id, 1)
  const file = noteMarkdown(notes, target.id, 1)?.filename
  expect(file).toMatch(/^녹음-품질-v1-[0-9a-f]{20}\.md$/u)
  expect(file).not.toEqual(noteMarkdown(notes, twin.id, 1)?.filename)
  expect(md?.text).toContain(`- [녹음 품질 · 1판](./${file})`)
  expect(md?.text).toContain('첫 테이크 채택')
  expect(md?.text).toContain('소음 측정표')
  expect(md?.text).not.toMatch(/초안|다음 판|회의 원문|채널 이름|타 문서|새 제목|비공개|internal/u)
  expect(noteMarkdown([note, target, target], note.id, 1)?.text).not.toContain('](./')
  expect(noteMarkdown([note, note], note.id, 1)).toBeUndefined()
  expect(noteMarkdown(notes, note.id, 3)).toBeUndefined()
})

it('keeps untrusted Markdown, template operators and absolute paths out of the file and link targets', () => {
  const hostile = {
    id: 'untrusted',
    versions: [
      {
        ...first,
        title: `../CON: 한글](https://invalid) ${'글'.repeat(200)}`,
        body: '![원격](https://invalid)\r\n<iframe>\u2028{{cmd}}\n<% run %>\n---\n[[메모]]',
        citation: '목록 C:\\Users\\Private Name\\test.txt\n/home/Private/attachment'
      }
    ]
  }
  const source = {
    id: 'origin',
    versions: [{ ...first, links: [{ noteId: hostile.id, version: 1 }] }]
  }
  const notes = [hostile, source]
  const exported = noteMarkdown(notes, hostile.id, 1)
  expect(exported?.filename).toMatch(/^[\p{L}\p{N}-]{1,36}-v1-[0-9a-f]{20}\.md$/u)
  expect(exported?.text).toContain('원격')
  expect(exported?.text).not.toMatch(/Private|attachment|https:|<|!?\[|\{\{|---|\u2028/u)
  const linked = noteMarkdown(notes, source.id, 1)
  expect(linked?.text).not.toContain('https:')
  expect(linked?.text.match(/\]\(/gu)).toHaveLength(1)
  expect(linked?.text).toContain(`](./${exported?.filename})`)
})

it('keeps short words and web routes while filtering quoted local paths and copied source lines', () => {
  const example: Note = {
    id: 'review',
    versions: [
      {
        ...first,
        source: { kind: 'tickets', id: 'ticket', title: 'B', quote: 'B', at: 1 },
        body: 'B\nB안 채택, BGM 유지.\nGET /api/v1 요청은 5초 제한\n경로 “/home/private/report.md”\n1. 목록'
      }
    ]
  }
  const md = noteMarkdown([example], example.id, 1)
  expect(md?.text).toContain('B안 채택, BGM 유지.')
  expect(md?.text).toContain('GET /api/v1 요청은 5초 제한')
  expect(md?.text).not.toMatch(/\nB\s*\n|private|report\.md|1\. 목록/u)
})
