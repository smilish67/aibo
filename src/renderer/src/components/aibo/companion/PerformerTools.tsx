import { useState } from 'react'
import { MessageCircle, SlidersHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  supportsGesture,
  type CompanionBridge,
  type CompanionGesture,
  type CompanionState
} from '../../../../../shared/aibo/companion'
import type { Area } from '../area-store'
import CompanionNote from './CompanionNote'
import type { useCompanion } from './useCompanion'

type Props = {
  area: Area
  session: ReturnType<typeof useCompanion>
  bridge: CompanionBridge
  state: CompanionState
}

function Previews({ session, state }: Pick<Props, 'session' | 'state'>) {
  const t = useTranslate()
  const labels: Record<CompanionGesture, string> = {
    fold: t('aibo.performer_move_fold', 'Fold arms'),
    relax: t('aibo.performer_move_relax', 'Lower arms'),
    nod: t('aibo.performer_move_nod', 'Nod'),
    tilt: t('aibo.performer_move_tilt', 'Tilt head'),
    shrug: t('aibo.performer_move_shrug', 'Shrug'),
    chin: t('aibo.performer_move_chin', 'Rest chin'),
    tuck: t('aibo.performer_move_tuck', 'Brush back hair'),
    tie: t('aibo.performer_move_tie', 'Adjust tie'),
    sleeve: t('aibo.performer_move_sleeve', 'Hold sleeve'),
    heart: t('aibo.performer_move_heart', 'Hand over heart'),
    giggle: t('aibo.performer_move_giggle', 'Giggle'),
    stretch: t('aibo.performer_move_stretch', 'Stretch'),
    wink: t('aibo.performer_move_wink', 'Wink'),
    lean: t('aibo.performer_move_lean', 'Lean in'),
    scan: t('aibo.performer_move_scan', 'Look around'),
    doubleNod: t('aibo.performer_move_doublenod', 'Nod twice'),
    shake: t('aibo.performer_move_shake', 'Shake head'),
    sigh: t('aibo.performer_move_sigh', 'Sigh'),
    bow: t('aibo.performer_move_bow', 'Bow'),
    wave: t('aibo.performer_move_wave', 'Wave'),
    explain: t('aibo.performer_move_explain', 'Explain')
  }
  const { face } = state
  const [recent, remember] = useState<CompanionGesture[]>([])
  const gestures = face.gestures
  if (gestures?.length && gestures !== recent) {
    remember(gestures)
  }
  return (
    <div className="space-y-2">
      <h4 className="font-medium">{t('aibo.performer_gestures', 'Preview gestures')}</h4>
      <div className="flex flex-wrap gap-1.5">
        {recent.map((gesture) => (
          <Button
            type="button"
            variant="outline"
            size="sm"
            key={gesture}
            disabled={
              session.busy || !gestures?.includes(gesture) || !supportsGesture(face, gesture)
            }
            onClick={() => void session.run({ kind: 'previewGesture', gesture })}
          >
            {labels[gesture]}
          </Button>
        ))}
      </div>
      {!gestures?.length ? (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'aibo.performer_wait',
            'Available gestures appear when the model is ready and no call or reply is in progress.'
          )}
        </p>
      ) : (
        face.tab && (
          <p className="text-xs text-muted-foreground">
            {t(
              'aibo.performer_move_hint',
              'Choosing a gesture may collapse the open panel in Amadeus.'
            )}
          </p>
        )
      )}
    </div>
  )
}

export default function PerformerTools({ area, session, bridge, state }: Props) {
  const t = useTranslate()
  const { face } = state
  const model = face.kind === 'vrm' ? 'VRM' : face.kind === 'live2d' ? 'Live2D' : undefined
  return (
    <div className="space-y-5 min-w-0 text-sm">
      <div className="space-y-2">
        <h4 className="font-medium">{model ?? t('aibo.performer_waiting', 'Checking model')}</h4>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            disabled={session.busy}
            onClick={() => void session.run({ kind: face.tab === 'chat' ? 'collapse' : 'compose' })}
          >
            <MessageCircle />
            {face.tab === 'chat'
              ? t('aibo.collapse_panel_928189', 'Collapse panel')
              : t('aibo.open_chat_764376', 'Open chat')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={session.busy}
            onClick={() => void session.run({ kind: 'tab', tab: 'settings' })}
          >
            <SlidersHorizontal />
            {t('aibo.performer_settings', 'Voice and motion settings')}
          </Button>
        </div>
      </div>
      {model && <Previews key={model} state={state} session={session} />}
      <div className="border-t pt-4 space-y-2">
        <h4 className="font-medium break-words">
          {t('aibo.performer_current_area', 'Save to {{area}}', { area: area.title })}
        </h4>
        <p className="text-xs text-muted-foreground">
          {t(
            'aibo.performer_scope',
            'This conversation continues across areas on this PC. Review the reply before saving it in the selected area.'
          )}
        </p>
        <CompanionNote area={area} bridge={bridge} state={state} />
      </div>
    </div>
  )
}
