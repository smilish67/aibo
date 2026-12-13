import { useTranslate } from '@/i18n/use-translate'
import type { Area } from '../area-store'
import type { Dispatch } from '../sessions/delegation'

// Only the original request knows the explicit launch model. A chat can change models later.
export function RequestedModel({ area, row }: { area: Area; row: Dispatch }) {
  const t = useTranslate()
  const original = area.dispatches.filter(
    (entry) =>
      entry.requestedModel &&
      entry.tabId === row.tabId &&
      entry.createdAt === row.createdAt &&
      entry.sessionId === row.sessionId &&
      entry.host === row.host &&
      entry.worktreeId === row.worktreeId &&
      entry.agent === row.agent &&
      entry.personId === row.personId
  )
  const model = original.length === 1 ? original[0].requestedModel : undefined
  return model ? (
    <p className="text-xs text-muted-foreground select-text wrap-anywhere">
      {t('aibo.brain_requested', 'Requested model · {{model}}', { model })}
    </p>
  ) : null
}
