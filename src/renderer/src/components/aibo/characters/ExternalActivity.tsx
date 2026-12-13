// @protected-copy scope=file
import { CornerUpLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAreas, type Area } from '../area-store'
import type { Colleague } from '../colleagues/model'
import { useWaitingForExternal } from './external-progress'

type Props = {
  area: Area
  selected: string
  onSelect: (id: string) => void
}
export function ExternalActivity({ area, selected, onSelect }: Props) {
  const profileId = useAreas((state) => state.profileId)
  if (!profileId || !area.externalBrains?.length) {
    return null
  }
  return (
    <div className="flex flex-wrap gap-2 empty:hidden" aria-live="polite">
      {area.people.map(
        (person) =>
          person.id !== selected && (
            <Waiting
              key={person.id}
              profileId={profileId}
              areaId={area.id}
              person={person}
              onSelect={onSelect}
            />
          )
      )}
    </div>
  )
}

function Waiting({
  profileId,
  areaId,
  person,
  onSelect
}: {
  profileId: string
  areaId: string
  person: Colleague
  onSelect: Props['onSelect']
}) {
  const t = useTranslate()
  const waiting = useWaitingForExternal(profileId, areaId, person.id)
  return waiting ? (
    <Button
      type="button"
      size="sm"
      variant="ghost-muted"
      className="max-w-full"
      onClick={() => onSelect(person.id)}
    >
      <CornerUpLeft aria-hidden />
      <bdi className="truncate">{person.name}</bdi>
      <span>{t('aibo.external_other_waiting', 'Waiting for an external reply')}</span>
    </Button>
  ) : null
}
