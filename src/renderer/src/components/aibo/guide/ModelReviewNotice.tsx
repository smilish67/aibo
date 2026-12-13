// @protected-copy scope=file
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { DialogError, DialogWarning } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import type { Colleague } from '../colleagues/model'
import type { ModelReview } from './entry'

type Props = { review: ModelReview; person: Colleague; hasPaths: boolean }

export function ModelReviewNotice({ review, person, hasPaths }: Props) {
  const t = useTranslate()
  const saving = useDeferredPending(review.status === 'saving')
  if (review.status === 'saving') {
    return saving ? (
      <p role="status" className="text-xs text-muted-foreground">
        {t('aibo.web_clip_saving', 'Saving changes…')}
      </p>
    ) : null
  }
  if (review.status === 'unconfirmed') {
    return (
      <DialogError>
        {t(
          'aibo.guide_edit_unconfirmed',
          'Could not confirm the save. Nothing was sent. Check the workspace and colleague settings before choosing the recipient again.'
        )}
      </DialogError>
    )
  }
  const { previous } = review
  const agentChanged = previous.agent !== person.agent
  const label = ({ agent, chatModel }: ModelReview['previous']) => {
    const model = chatModel ?? t('aibo.people_model_default', 'Agent default')
    return agentChanged ? `${structuredAgentLabel(agent)} · ${model}` : model
  }
  const notice = [
    t(
      'aibo.guide_edit_review',
      'Your request is still unsent. Choose a chat again because existing chats keep their own model.'
    ),
    review.hadRecords &&
      t('aibo.guide_edit_records', 'Reselect the Arcadia records you want to include.'),
    review.removedPaths &&
      t('aibo.guide_edit_removed', 'Copied file paths were removed from the request.'),
    hasPaths &&
      t('aibo.guide_edit_copies', 'Confirm the copied file paths again for the selected chat.')
  ]
  return (
    <div role="status" className="space-y-1 wrap-anywhere">
      <p className="text-xs font-medium">
        {agentChanged || previous.chatModel !== person.chatModel
          ? t('aibo.guide_edit_saved', 'Saved new chat model · {{before}} → {{after}}', {
              before: label(previous),
              after: label(person)
            })
          : t(
              'aibo.guide_edit_same',
              'Saved colleague changes. New chat model unchanged · {{model}}',
              { model: label(person) }
            )}
      </p>
      <DialogWarning>{notice.filter(Boolean).join(' ')}</DialogWarning>
    </div>
  )
}
