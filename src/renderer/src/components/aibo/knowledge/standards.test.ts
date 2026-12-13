import { expect, it } from 'vitest'
import {
  defaultRecords,
  parseRecords,
  promoteDraft,
  type Note,
  type SharedChannels
} from '../records/model'
import { approvedKnowledge } from './model'
import { availableNotes, standardKeys } from './standards'

const evidence = {
  kind: 'channels' as const,
  id: 'decision',
  at: 100,
  replyCount: 0,
  title: 'Studio',
  quote: 'We tested both voices'
}
const draft = { title: 'Voice', body: 'Use B', citation: 'Test report', source: evidence }
const approved = promoteDraft({ id: 'voice', draft, versions: [] }, 200)
const standard = approvedKnowledge([approved])[0].key
const pinned: Note = { ...approved, standard, watch: { enabled: true, through: 0 } }
const empty = { channels: [] }

it('preserves a pinned approval while editing, but never promotes a new version into a standard', () => {
  const note = { ...pinned, draft: { ...draft, body: 'Use C' } }
  const restored = parseRecords(JSON.parse(JSON.stringify({ ...defaultRecords(), notes: [note] })))
  expect(standardKeys(restored?.notes ?? [], empty)).toEqual([standard])
  const next = promoteDraft(note, 300)
  expect(next.standard).toBeUndefined()
  expect(standardKeys([{ ...next, standard }], empty)).toEqual([])
  const replacement = promoteDraft({ ...note, versions: [] }, 200)
  expect(standardKeys([{ ...replacement, standard }], empty)).toEqual([])
})

it('pauses watched approvals for new evidence and rejects ambiguous identities before filtering', () => {
  const channels: SharedChannels = {
    channels: [
      {
        id: 'room',
        title: 'Studio',
        areaIds: [],
        threads: [
          {
            id: 'decision',
            text: evidence.quote,
            at: 100,
            replies: [
              {
                id: 'reply',
                text: 'Correction',
                at: 250,
                file: { areaId: 'voice', id: 'retest', title: 'test.txt' }
              }
            ]
          }
        ]
      }
    ]
  }
  const reviewed = { ...pinned, watch: { enabled: true, through: 1 } }
  expect(standardKeys([pinned], channels)).toEqual([])
  expect(availableNotes([{ ...pinned, standard: undefined }], channels)).toEqual([])
  expect(standardKeys([reviewed], channels)).toEqual([standard])
  expect(availableNotes([reviewed, pinned], channels)).toEqual([])
  expect(standardKeys([reviewed, pinned], channels)).toEqual([])
})

it('does not treat copied source text as an actionable standard after projection', () => {
  const copy = promoteDraft(
    { id: 'copy', draft: { ...draft, body: evidence.quote }, versions: [] },
    200
  )
  const key = approvedKnowledge([copy])[0].key
  expect(standardKeys([{ ...copy, standard: key }], empty)).toEqual([])
})
