import type { Area } from '../area-schema'
import type { WorkspaceLink } from '../area-catalog'
import type { Colleague } from '../colleagues/model'
import type { SharedChannels } from '../records/model'
import { repeatedRecords, type RepeatedRecord } from './repeated'
import { preferenceMatches, type Preference } from './preferences'

export type Recommendation = RepeatedRecord & { preference?: Preference }

// A title match must not bypass a hidden record or a colleague's saved condition.
export function canSuggestByTitle(
  area: Pick<Area, 'recordHints' | 'preferences'>,
  personId: string | undefined,
  key: string
): boolean {
  const same = (row: { personId: string; key: string }) =>
    row.personId === personId && row.key === key
  return (
    !area.recordHints?.disabled &&
    !area.recordHints?.hidden.some(same) &&
    !area.preferences?.some(same)
  )
}

export function preferredRecords(
  records: RepeatedRecord[],
  rows: Preference[] | undefined,
  personId: string,
  text: string
): Recommendation[] {
  const conditions = new Map(
    rows?.filter((row) => row.personId === personId).map((row) => [row.key, row])
  )
  const matching: Recommendation[] = []
  const regular: Recommendation[] = []
  for (const record of records) {
    const preference = conditions.get(record.entry.key)
    if (!preference) {
      regular.push(record)
    } else if (preferenceMatches(preference.phrase, text)) {
      matching.push({ ...record, preference })
    }
  }
  return [...matching, ...regular].slice(0, 3)
}

// Inspect a saved rule on demand even when suggestions are off. Never use this for attachment.
export function preferenceEvidence(
  area: Area,
  person: Colleague,
  channels: SharedChannels,
  workspace: WorkspaceLink,
  rule: Preference
) {
  if (person.id !== rule.personId || !area.preferences?.includes(rule)) {
    return
  }
  return repeatedRecords({ ...area, recordHints: undefined }, person, channels, workspace).find(
    ({ entry }) => entry.key === rule.key
  )
}
