import { MessageCircle, Pin, PinOff } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { updateArea, useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { addressGuide } from '../guide/entry'
import { destinationKey } from '../guide/GuidePeople'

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
    </div>
  )
}
