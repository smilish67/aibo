import { describe, expect, it } from 'vitest'
import { defaultRecords, parseRecords, promoteDraft, type Note } from './model'
import { backlinks, linkCandidates, linkTarget } from './note-links'

const first = { title: '녹음 품질 기준', body: '무음 5초', citation: '청취표', approvedAt: 1 }
const second = { ...first, title: 'Studio 품질 기준', body: '무음 7초', approvedAt: 2 }
const quality: Note = { id: 'quality', versions: [first, second] }
const pin = { noteId: 'quality', version: 1 }
const pilot = { title: '파일럿 녹음', body: '5초 적용', citation: '검토 회의' }
const approved = { ...pilot, links: [pin], approvedAt: 3 }
const source: Note = { id: 'pilot', versions: [approved] }

describe('Arcadia edition links', () => {
  it('keeps the cited edition across renames, reordering and approval of a replacement link', () => {
    const editing = { ...source, draft: { ...pilot, links: [{ noteId: 'quality', version: 2 }] } }
    const records = {
      ...defaultRecords(),
      notes: [editing, { id: 'copy', versions: [first] }, quality]
    }
    const restored = parseRecords(JSON.parse(JSON.stringify(records)))
    if (!restored) {
      throw new Error('Could not restore linked records')
    }
    const [note] = restored.notes
    expect(linkTarget(restored.notes, note.id, pin)).toEqual({ ...pin, edition: first })
    expect(backlinks(restored.notes, 'quality')).toEqual([
      { noteId: 'pilot', version: 1, edition: approved, targetVersion: 1 }
    ])
    const next = promoteDraft(note, 4)
    expect(next.versions[0].links).toEqual([pin])
    expect(backlinks([quality, next], 'quality')).toEqual([
      {
        noteId: 'pilot',
        version: 2,
        edition: { ...editing.draft, approvedAt: 4 },
        targetVersion: 2
      }
    ])
    const removed = promoteDraft({ ...next, draft: { ...pilot, links: [] } }, 5)
    expect(backlinks([quality, removed], 'quality')).toEqual([])
    expect(removed.versions[0].links).toEqual([pin])
  })

  it('searches only current approved titles and excludes self, drafts and already linked IDs', () => {
    const editing = { ...quality, draft: pilot }
    const draft = { id: 'draft', versions: [], draft: { ...pilot, title: 'Studio' } }
    const notes = [editing, draft, source]
    expect(linkCandidates(notes, 'pilot', [], ' STUDIO ')).toEqual([
      { noteId: 'quality', version: 2, edition: second }
    ])
    expect(linkCandidates(notes, 'pilot', [], '녹음')).toEqual([])
    expect(linkCandidates(notes, 'pilot', [], '무음')).toEqual([])
    expect(linkCandidates(notes, 'pilot', [pin], '')).toEqual([])
    expect(linkTarget(notes, 'pilot', { noteId: 'draft', version: 1 })).toBeUndefined()
  })

  it('disables ambiguous IDs on either end even if the duplicate has no approved editions', () => {
    for (const id of ['quality', 'pilot']) {
      const notes = [source, quality, { id, draft: pilot, versions: [] }]
      expect(linkTarget(notes, 'pilot', pin)).toBeUndefined()
      expect(linkCandidates(notes, 'pilot', [], '')).toEqual([])
      expect(backlinks(notes, 'quality')).toEqual([])
    }
  })

  it('never substitutes a different target or edition for missing, self or invalid links', () => {
    const notes = [source, { id: 'copy', versions: [first] }]
    expect(linkTarget(notes, 'pilot', pin)).toBeUndefined()
    expect(backlinks(notes, 'quality')).toEqual([])
    expect(linkTarget([quality], 'quality', pin)).toBeUndefined()
    expect(backlinks([{ id: 'quality', versions: [approved] }], 'quality')).toEqual([])
    for (const version of [0, -1, 1.5, 3]) {
      const link = { noteId: 'quality', version }
      const broken = { ...source, versions: [{ ...approved, links: [link] }] }
      expect(linkTarget([quality, broken], 'pilot', link)).toBeUndefined()
      expect(backlinks([quality, broken], 'quality')).toEqual([])
    }
  })

  it('accepts empty and full link lists but preserves the draft when links cannot be persisted', () => {
    const links = Array.from({ length: 24 }, (_, i) => ({ noteId: String(i), version: 1 }))
    const full = { ...source, draft: { ...pilot, links } }
    const saved = promoteDraft(full, 4)
    const records = { ...defaultRecords(), notes: [{ ...saved, draft: { ...pilot, links: [] } }] }
    expect(parseRecords(records)).toEqual(records)
    expect(saved.versions[1].links).toEqual(links)
    expect(linkCandidates([full, quality], 'pilot', links, '')).toEqual([])
    for (const invalid of [[...links, pin], [{ ...pin, version: 0 }], [{ ...pin, version: 1.5 }]]) {
      const note = { ...source, draft: { ...pilot, links: invalid } }
      expect(parseRecords({ ...defaultRecords(), notes: [note] })).toBeUndefined()
      expect(promoteDraft(note, 4)).toBe(note)
    }
  })
})
