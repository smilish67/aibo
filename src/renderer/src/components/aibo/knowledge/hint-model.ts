import { z } from 'zod'

const hiddenHint = z.strictObject({
  personId: z.string().min(1).max(128),
  key: z.string().min(1).max(1024)
})
type HiddenHint = z.infer<typeof hiddenHint>
export type HintChange = 'enable' | 'disable' | HiddenHint | { type: 'restore'; personId: string }

export const hintSettings = z
  .strictObject({
    disabled: z.boolean(),
    hidden: z.array(hiddenHint.nullable().catch(null))
  })
  .transform(({ disabled, hidden }) => ({
    disabled: disabled || hidden.includes(null),
    hidden: hidden.filter((item) => item !== null)
  }))
  .optional()
  .catch(() => ({ disabled: true, hidden: [] }))

type HintSettings = z.infer<typeof hintSettings>

export function hiddenHintCount(current: HintSettings, personId: string): number {
  const keys = new Set<string>()
  for (const item of current?.hidden ?? []) {
    if (item.personId === personId) {
      keys.add(item.key)
    }
  }
  return keys.size
}

export function changeHints(current: HintSettings, change: HintChange) {
  const hidden = current?.hidden ?? []
  if (change === 'enable' || change === 'disable') {
    const disabled = change === 'disable'
    return !!current?.disabled === disabled ? current : { disabled, hidden }
  }
  if ('type' in change) {
    const remaining = hidden.filter((item) => item.personId !== change.personId)
    return remaining.length === hidden.length
      ? current
      : { disabled: !!current?.disabled, hidden: remaining }
  }
  if (
    current?.disabled ||
    hidden.some((item) => item.personId === change.personId && item.key === change.key)
  ) {
    return current
  }
  const parsed = hiddenHint.safeParse(change)
  if (!parsed.success) {
    return current
  }
  return { disabled: false, hidden: [...hidden, parsed.data] }
}

export function toggleHintAttachment(keys: readonly string[], key: string): string[] {
  return keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]
}
