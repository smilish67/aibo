import { isTuiAgent } from '../../../../../shared/agent-launch/catalog/tui-agent-config'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { RequestedModel } from './RequestedModel'
import { SentKnowledge } from '../knowledge/SentKnowledge'
import { Check, ArrowUpRight, CircleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { useAreas } from '../area-store'
import { openArea } from '../area-navigation'
import type { Dispatch } from '../sessions/delegation'
import { visitChat } from './GuideHistory'
import { closeGuide } from './entry'
export type Receipt = { areaId: string; row: Dispatch; resumed: boolean }

export function Sent({ profile, result }: { profile: string; result: Receipt }) {
  const t = useTranslate()
  const area = useAreas((s) => s.areas.find((a) => !a.archived && a.id === result.areaId))
  const row = area?.dispatches.find((r) => r.token === result.row.token)
  const accepted = result.row.acceptance === 'accepted'
  const rejected = result.row.acceptance === 'rejected'
  const changed = t('aibo.team_result_changed', 'Check the original area and chat connection.')
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <span className="flex items-center gap-2">
            {accepted ? <Check className="size-4" /> : <CircleAlert className="size-4" />}
            {accepted
              ? t('aibo.guide_sent', 'Sent to {{name}}', { name: result.row.sender })
              : rejected
                ? t('aibo.guide_rejected', 'The brain did not accept this request.')
                : t(
                    'aibo.guide_unconfirmed',
                    'Could not confirm that the brain received this request.'
                  )}
          </span>
        </DialogTitle>
        <DialogDescription>
          {!accepted
            ? t(
                'aibo.guide_check_original',
                'The request was recorded in the chat. Open it to check what happened before trying again. Aibo will not resend it automatically.'
              )
            : result.resumed
              ? t('aibo.guide_resumed', 'Continued in the existing chat.')
              : t('aibo.guide_created', 'Started a new chat.')}
        </DialogDescription>
      </DialogHeader>
      {area && row ? (
        <div className="space-y-3">
          <div className="rounded-md border p-3 space-y-1">
            <p className="text-xs text-muted-foreground break-words">
              {area.project} / {area.title} / {row.sender}
            </p>
            <p className="text-sm break-words">{row.directLabel}</p>
            {isTuiAgent(row.agent) && (
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {t('aibo.brain_receipt', 'Brain · {{name}}', {
                  name: structuredAgentLabel(row.agent)
                })}
              </p>
            )}
            <RequestedModel area={area} row={row} fresh={!result.resumed} />
            <SentKnowledge notes={area.records.notes} row={row} />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                closeGuide(true)
                openArea(area.id, 'sessions')
              }}
            >
              {t('aibo.guide_view_area', 'View sessions')}
            </Button>
            <Button
              size="sm"
              onClick={() => visitChat({ profile, area, row }, () => closeGuide(true), changed)}
            >
              {t('aibo.guide_visit', 'Open chat')}
              <ArrowUpRight />
            </Button>
          </div>
        </div>
      ) : (
        <DialogError>{changed}</DialogError>
      )}
    </>
  )
}
