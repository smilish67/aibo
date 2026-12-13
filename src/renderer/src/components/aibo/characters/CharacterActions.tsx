import { FilePenLine, MessageCircle, Pin, PinOff } from 'lucide-react'
import { useId } from 'react'
import { toast } from 'sonner'
import { usePrefersReducedMotion } from '@/hooks/theme/usePrefersReducedMotion'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { SecuritySurface } from '@/components/ui/security-surface'
import { updateArea, useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { addressGuide } from '../guide/entry'
import { destinationKey } from '../guide/GuidePeople'
import { dismissFirstRequest, openFirstRequest, useFirstRequest } from '../setup/first-request'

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
  const first = useFirstRequest(profile, area, person)
  const hint = useId()
  const queueFull = t(
    'aibo.guide_queue_full',
    'Review your pending requests before adding another.'
  )
  const pinned = area.companionId === person.id
  const label = pinned
    ? t('aibo.cast_hide', 'Hide from sidebar')
    : t('aibo.cast_pin', 'Keep beside me')
  const PinIcon = pinned ? PinOff : Pin
  return (
    <div className="flex flex-wrap gap-1.5 items-center">
      {first && profile && (
        <SecuritySurface>
          <div className="basis-full min-w-0 flex flex-wrap items-center gap-1.5 pb-1.5">
            <Button
              size="sm"
              type="button"
              className="max-w-full min-h-8 h-auto whitespace-normal text-left"
              aria-haspopup="dialog"
              aria-describedby={hint}
              onClick={() => {
                const result = openFirstRequest(first, profile, area, person)
                if (result === 'full') {
                  toast.error(queueFull)
                } else if (result === 'changed') {
                  toast.error(
                    t(
                      'aibo.setup_first_unavailable',
                      'The original task is unavailable. Write a new request for this colleague.'
                    )
                  )
                }
              }}
            >
              <FilePenLine />
              {t('aibo.setup_first_ask', 'Use my original task')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => dismissFirstRequest(first)}
            >
              {t('aibo.setup_first_skip', 'Skip')}
            </Button>
            <p id={hint} className="basis-full text-xs text-muted-foreground">
              {t(
                'aibo.setup_first_hint',
                'Review the draft before assigning the task in a new chat.'
              )}
            </p>
          </div>
        </SecuritySurface>
      )}
      <Button
        size="sm"
        type="button"
        variant={first ? 'outline' : 'default'}
        className="max-w-full"
        disabled={!profile}
        onClick={() => {
          if (profile && !addressGuide(profile, destinationKey(area, person))) {
            toast.error(queueFull)
          }
        }}
      >
        <MessageCircle />
        <span className="truncate">
          {t('aibo.cast_ask', 'Ask {{name}}', { name: person.name })}
          {area.externalBrains?.some((link) => link.personId === person.id) && (
            <> · {structuredAgentLabel(person.agent)}</>
          )}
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
