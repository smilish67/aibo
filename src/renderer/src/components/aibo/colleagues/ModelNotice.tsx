import { useTranslate } from '@/i18n/use-translate'

export function ModelNotice({ model, fresh }: { model?: string; fresh: boolean }) {
  const t = useTranslate()
  return (
    <span className="block text-xs text-muted-foreground wrap-anywhere">
      {fresh
        ? t('aibo.brain_new_request', 'Model for new chats · {{model}}', {
            model: model ?? t('aibo.people_model_default', 'Agent default')
          })
        : t(
            'aibo.brain_resume_request',
            'This chat keeps its own model. Your new chat preference does not apply.'
          )}
    </span>
  )
}
