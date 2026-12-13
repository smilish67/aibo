import type { Draft, Note } from './model'

export type NoteLink = NonNullable<Draft['links']>[number]
export type LinkedEdition = NoteLink & { edition: Note['versions'][number] }
type Backlink = LinkedEdition & { targetVersion: number }
export const noteLinkLimit = 24

function noteIndex(notes: readonly Note[]) {
  // Keep duplicate IDs ambiguous even when only one copy has an approved edition.
  const index = new Map<string, Note | null>()
  for (const note of notes) {
    index.set(note.id, index.has(note.id) ? null : note)
  }
  return index
}

function editionAt(note: Note, version: number): LinkedEdition | undefined {
  if (!Number.isSafeInteger(version) || version < 1) {
    return
  }
  const edition = note.versions[version - 1]
  return edition ? { noteId: note.id, version, edition } : undefined
}

export function linkTarget(
  notes: readonly Note[],
  sourceId: string,
  { noteId, version }: NoteLink
): LinkedEdition | undefined {
  const index = noteIndex(notes)
  const target = index.get(noteId)
  if (!target || sourceId === noteId || index.get(sourceId) === null) {
    return
  }
  return editionAt(target, version)
}

export function linkCandidates(
  notes: readonly Note[],
  sourceId: string,
  links: readonly NoteLink[],
  query: string
): LinkedEdition[] {
  if (links.length >= noteLinkLimit) {
    return []
  }
  const index = noteIndex(notes)
  if (index.get(sourceId) === null) {
    return []
  }
  const excluded = new Set([sourceId, ...links.map((link) => link.noteId)])
  const search = query.trim().toLowerCase()
  const candidates: LinkedEdition[] = []
  for (const note of index.values()) {
    if (!note || excluded.has(note.id)) {
      continue
    }
    const current = editionAt(note, note.versions.length)
    if (current?.edition.title.toLowerCase().includes(search)) {
      candidates.push(current)
    }
  }
  return candidates
}

export function backlinks(notes: readonly Note[], targetId: string): Backlink[] {
  const index = noteIndex(notes)
  const target = index.get(targetId)
  if (!target) {
    return []
  }
  const results: Backlink[] = []
  for (const note of index.values()) {
    if (!note || note.id === targetId) {
      continue
    }
    const current = editionAt(note, note.versions.length)
    const link = current?.edition.links?.find(({ noteId }) => noteId === targetId)
    if (current && link && editionAt(target, link.version)) {
      results.push({ ...current, targetVersion: link.version })
    }
  }
  return results
}
