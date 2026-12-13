import { useRef, useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight, MessageCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useOsFileDropOwner } from '@/lib/files/drop/use-os-file-drop-owner'
import { useTranslate } from '@/i18n/use-translate'
import { useAreas, updateArea, type Area } from '../area-store'
import { openArea } from '../area-navigation'
import type { Colleague } from '../colleagues/model'
import { importAreaFiles } from '../files'
import { removeCopy } from '../files/file-library'
import { useStatusLabel } from '../guide/GuideHistory'
import { addressGuide } from '../guide/entry'
import { destinationKey } from '../guide/GuidePeople'
import { IconAction } from '../home/HomeControls'
import { CharacterFace } from './CharacterFace'
import { useActivity } from './CharacterReply'

export default function PinnedCharacter({ area }: { area: Area }) {
  const person = area.people.find((p) => p.id === area.companionId)
  return person ? <Companion area={area} person={person} key={person.id} /> : null
}

function Companion({ area, person }: { area: Area; person: Colleague }) {
  const t = useTranslate()
  const [show, expand] = useState(true)
  const labels = useStatusLabel()
  const { status } = useActivity(area, person)
  const profile = useAreas((s) => s.profileId)
  const root = useRef<HTMLDivElement>(null)
  const accept = async (files: File[]) => {
    if (!profile || !files.length) {
      return
    }
    try {
      const imported = await importAreaFiles(area.id, files)
      const state = useAreas.getState()
      const active = state.areas.find((a) => a.id === area.id)
      if (
        state.profileId !== profile ||
        !active ||
        active.archived ||
        active.binding !== area.binding
      ) {
        await Promise.all(imported.map((f) => removeCopy(area.id, f.id)))
        return
      }
      updateArea(area.id, { files: [...imported, ...active.files] })
      toast.success(
        t('aibo.cast_dropped', 'Saved {{count}} file(s) in {{area}}. Nothing has been sent.', {
          count: imported.length,
          area: active.title
        }),
        {
          action: {
            label: t('aibo.cast_show_files', 'Show files'),
            onClick: () => openArea(area.id, 'files', imported[0]?.id)
          }
        }
      )
    } catch (e) {
      toast.error(
        e instanceof Error ? e.message : t('aibo.cast_drop_error', 'Could not copy these files.')
      )
    }
  }
  const drop = useOsFileDropOwner(root, { kind: 'files', onFiles: (files) => void accept(files) })
  const Chevron = show ? ChevronDown : ChevronRight
  return (
    <div ref={drop} className="min-w-0 space-y-1 border-y border-sidebar-border py-1.5">
      <div className="flex items-center min-w-0">
        <Button
          type="button"
          size="toolbar"
          variant="ghost-muted"
          className="min-w-0 flex-1 justify-start"
          aria-expanded={show}
          onClick={() => expand(!show)}
        >
          <Chevron />
          <span className="truncate">{person.name}</span>
        </Button>
        <IconAction
          label={t('aibo.cast_open', 'Open character studio')}
          onClick={() => openArea(area.id, 'characters', person.id)}
        >
          <ArrowUpRight />
        </IconAction>
      </div>
      {show && (
        <>
          {person.character?.modelId && (
            <div className="h-40 w-full">
              <CharacterFace
                area={area}
                name={person.name}
                modelId={person.character.modelId}
                compact
                mood={
                  status === 'working'
                    ? 'thinking'
                    : status === 'waiting'
                      ? 'listening'
                      : status === 'done'
                        ? 'happy'
                        : 'idle'
                }
              />
            </div>
          )}
          <div className="px-2 text-xs text-muted-foreground truncate">
            {status ? labels[status] : area.title}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full min-w-0"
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
          <p className="text-xs text-muted-foreground px-2">
            {t('aibo.cast_drop', 'Drop files here to keep a copy in this area.')}
          </p>
        </>
      )}
    </div>
  )
}
