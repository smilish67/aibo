import { useTranslate } from '@/i18n/use-translate'
import type { Area } from '../area-store'
import type { Dispatch } from '../sessions/delegation'

// Only the original request knows the explicit launch model. A chat can change models later.
function initialModel(area: Area, row: Dispatch) {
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
  return original.length === 1 ? original[0].requestedModel : undefined
}

export function RequestedModel({
  area,
  row,
  fresh = false
}: {
  area: Area
  row: Dispatch
  fresh?: boolean
}) {
  const t = useTranslate()
  const model = fresh ? row.requestedModel : initialModel(area, row)
  if (!fresh && !model) {
    return null
  }
  return (
    <p className="text-xs text-muted-foreground select-text wrap-anywhere">
      {!model
        ? t('aibo.brain_new_request', 'Model for new chats · {{model}}', {
            model: t('aibo.people_model_default', 'Agent default')
          })
        : fresh
          ? t('aibo.brain_requested', 'Requested model · {{model}}', { model })
          : t('aibo.brain_original', 'Model requested when this chat started · {{model}}', {
              model
            })}
    </p>
  )
}
