import { z } from 'zod'

const hiddenHint = z.strictObject({
  personId: z.string().min(1).max(128),
  key: z.string().min(1).max(1024)
})
type HiddenHint = z.infer<typeof hiddenHint>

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

export function changeHints(
  current: z.infer<typeof hintSettings>,
  change: 'enable' | 'disable' | 'reset' | HiddenHint
) {
  const hidden = current?.hidden ?? []
  if (change === 'enable' || change === 'disable') {
    const disabled = change === 'disable'
    return !!current?.disabled === disabled ? current : { disabled, hidden }
  }
  if (change === 'reset') {
    return hidden.length ? { disabled: !!current?.disabled, hidden: [] } : current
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
