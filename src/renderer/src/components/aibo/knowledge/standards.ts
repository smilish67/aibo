import { directText } from '../records/direct-text'
import { sourceUpdates } from '../records/citation'
import type { Note, SharedChannels } from '../records/model'
import { approvedKnowledge } from './model'

export function availableNotes(notes: Note[], channels: SharedChannels): Note[] {
  // Reject duplicate identities before filtering so a pending twin cannot make the other one valid.
  const counts = new Map<string, number>()
  for (const { id } of notes) {
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return notes.filter((note) => {
    const current = note.versions.at(-1)
    return (
      counts.get(note.id) === 1 &&
      (!current?.directReply || !!directText(current).body) &&
      !sourceUpdates(channels, note.watch, current?.source)
    )
  })
}

export function standardKey(note: Note): string | undefined {
  const entry = approvedKnowledge([note])[0]
  return entry?.body.trim() ? entry.key : undefined
}

export function areaStandards(notes: Note[], channels: SharedChannels): Map<string, string> {
  const pins = new Map<string, string>()
  for (const note of availableNotes(notes, channels)) {
    if (note.standard && note.standard === standardKey(note)) {
      pins.set(note.id, note.standard)
    }
  }
  return pins
}

export function standardKeys(notes: Note[], channels: SharedChannels): string[] {
  return [...areaStandards(notes, channels).values()]
}
