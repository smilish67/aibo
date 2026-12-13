import { MessageCircle, Pin, PinOff } from 'lucide-react'
import { useId } from 'react'
import { toast } from 'sonner'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { updateArea, useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { addressGuide } from '../guide/entry'
import { destinationKey } from '../guide/GuidePeople'

function ChatGuideSetting({ area }: { area: Area }) {
  const t = useTranslate()
  const reduced = usePrefersReducedMotion()
  const hint = useId()
  return (
    <div className="basis-full min-w-0 space-y-1">
      <Label variant="dialog" className="min-h-7 w-fit cursor-pointer">
        <Checkbox
          aria-describedby={hint}
          checked={area.guideMotion !== false}
          onCheckedChange={(checked) => updateArea(area.id, { guideMotion: checked === true })}
        />
        {t('aibo.cast_guide_motion', 'Guide me to the chat tab')}
      </Label>
      <p id={hint} className="text-xs text-muted-foreground">
        {reduced
          ? t('aibo.cast_guide_reduced', 'Reduce motion is on. Only the tab outline will appear.')
          : t(
              'aibo.cast_guide_hint',
              'When you open a direct request from the sidebar in this area, your companion points out the tab and returns.'
            )}
      </p>
    </div>
  )
}

export function CharacterActions({ area, person }: { area: Area; person: Colleague }) {
  const t = useTranslate()
  const profile = useAreas((s) => s.profileId)
  const pinned = area.companionId === person.id
  const label = pinned
    ? t('aibo.cast_hide', 'Hide from sidebar')
    : t('aibo.cast_pin', 'Keep beside me')
  const PinIcon = pinned ? PinOff : Pin
  return (
    <div className="flex flex-wrap gap-1.5 items-center">
      <Button
        size="sm"
        type="button"
        className="max-w-full"
        disabled={!profile}
        onClick={() => {
          if (profile && !addressGuide(profile, destinationKey(area, person))) {
            toast.error(
              t('aibo.guide_queue_full', 'Review your pending requests before adding another.')
            )
          }
        }}
      >
        <MessageCircle />
        <span className="truncate">
          {t('aibo.cast_ask', 'Ask {{name}}', { name: person.name })}
        </span>
      </Button>
      <Button
        aria-label={label}
        size="sm"
        variant="ghost-muted"
        type="button"
        onClick={() => updateArea(area.id, { companionId: pinned ? undefined : person.id })}
      >
        <PinIcon />
        {label}
      </Button>
      {pinned && person.character?.modelId && <ChatGuideSetting area={area} />}
    </div>
  )
}
