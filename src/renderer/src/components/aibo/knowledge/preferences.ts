import { z } from 'zod'
import { parseEditionKey } from './model'

const limit = 60

function validPhrase(value: string): boolean {
  return (
    /^.{1,60}$/u.test(value) &&
    value === value.trim() &&
    !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value) &&
    /(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u.test(value)
  )
}

const preference = z.strictObject({
  personId: z
    .string()
    .min(1)
    .max(128)
    .refine((id) => id === id.trim()),
  key: z
    .string()
    .max(1024)
    .refine((key) => key === key.trim() && !!parseEditionKey(key)?.id),
  phrase: z.string().refine(validPhrase),
  confirmedAt: z
    .number()
    .int()
    .positive()
    .refine((at) => new Date(at).getTime() === at)
})

export type Preference = z.infer<typeof preference>

function sameTarget(a: Preference, b: Preference): boolean {
  return a.personId === b.personId && a.key === b.key
}

const savedRows = z
  .array(preference)
  .refine(
    (rows) =>
      rows.length <= limit &&
      rows.every((row, i) => rows.findIndex((item) => sameTarget(item, row)) === i)
  )
  .optional()

// Only recover on read. An invalid edit must never become a deletion.
export const preferenceSettings = savedRows.catch(() => [])

const edit = z.strictObject({
  before: preference.optional(),
  after: preference.optional()
})

function comparable(value: string): string {
  return value.normalize('NFC').toLowerCase().replace(/\s+/gu, ' ')
}

export function preferenceMatches(phrase: string, text: string): boolean {
  return (
    typeof phrase === 'string' &&
    typeof text === 'string' &&
    validPhrase(phrase) &&
    comparable(text).includes(comparable(phrase))
  )
}

export function preferenceChange(
  rows: Preference[] | undefined,
  change: { before?: Preference; after?: Preference }
): Preference[] | undefined {
  const parsed = edit.safeParse(change)
  if (!parsed.success || !savedRows.safeParse(rows).success) {
    return rows
  }

  const current = rows ?? []
  const { before, after } = parsed.data
  if (!before) {
    if (!after || current.length >= limit || current.some((row) => sameTarget(row, after))) {
      return rows
    }
    return [...current, after]
  }

  const index = current.findIndex((row) => sameTarget(row, before))
  const found = current[index]
  if (!found || found.phrase !== before.phrase || found.confirmedAt !== before.confirmedAt) {
    return rows
  }
  if (!after) {
    return current.filter((_, i) => i !== index)
  }
  if (!sameTarget(before, after) || before.phrase === after.phrase) {
    return rows
  }
  return current.map((row, i) => (i === index ? after : row))
}
