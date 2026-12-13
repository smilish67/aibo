// @protected-copy scope=file
import { useId, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from '@/components/ui/collapsible'
import { DialogWarning } from '@/components/ui/dialog-parts'
import { Label } from '@/components/ui/label'
import { SecuritySurface } from '@/components/ui/security-surface'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { BrainEntry } from '../../../../../shared/aibo/brain-actions'
import { isBrainKey } from '../../../../../shared/aibo/brain-registry'
import { maxDraftLength } from '../../../../../shared/aibo/companion'
import { openArea } from '../area-navigation'
import { useAreas } from '../area-store'
import { recipientPrompt } from '../sessions/delegation'
import { teamWorkspace } from '../sessions/team-routing'
import { chooseExternal, connection, type ExternalTarget } from './external-request'
import { acknowledge, startExternal, useExternalProgress } from './external-progress'
import { ExternalFeedback, InterruptedRequest, type Status } from './ExternalFeedback'
export function ExternalBrain(target: ExternalTarget) {
  const { area, person, profileId, worktreeId } = target
  const t = useTranslate()
  const field = useId()
  const [list, setList] = useState<BrainEntry[]>()
  const [busy, setBusy] = useState<'loading' | 'saving' | 'asking'>()
  const [status, report] = useState<Status>()
  const [input, write] = useState('')
  const pending = useRef(false)
  const { running, interrupted } = useExternalProgress(target) ?? {}
  const disabled = useAreas(
    (s) => !!s.error || s.conflict || s.pending || s.profileId !== profileId
  )
  const local = useAppStore((s) => {
    const workspace = teamWorkspace(s, area)
    return (
      isBrainKey(person.id) &&
      workspace?.id === worktreeId &&
      workspace.host === LOCAL_EXECUTION_HOST_ID
    )
  })
  const registrationId = connection(area, person.id)
  const entry = list?.find((row) => row.registrationId === registrationId)
  const previous = area.records.notes.filter((note) => {
    const link = (note.draft ?? note.versions.at(-1))?.directReply?.external
    return link?.areaId === area.id && link.profileId === profileId && link.personId === person.id
  })

  async function run(action: 'loading' | 'saving' | 'asking', selected?: BrainEntry) {
    if (pending.current || !local || !window.aiboWorkspace || (running && action !== 'loading')) {
      return
    }
    pending.current = true
    setBusy(action)
    report(undefined)
    try {
      if (action === 'loading') {
        setList(undefined)
        const result = await window.aiboWorkspace.brains({ action: 'list', profileId })
        if (result.status === 'ok' && result.entries) {
          setList(result.entries)
        } else {
          report(result.status === 'background' ? 'background' : 'unavailable')
        }
      } else if (action === 'saving') {
        const saved = await chooseExternal(target, selected)
        report(saved ? (selected ? 'linked' : 'removed') : 'missing')
      } else if (entry && !interrupted) {
        const result = await startExternal(target, entry, input)
        if (result === 'saved') {
          report(result)
        }
        write('')
        if (result === 'unavailable') {
          setList(undefined)
        }
      }
    } catch {
      report(action === 'asking' ? 'uncertain' : 'unavailable')
    }
    pending.current = false
    setBusy(undefined)
  }

  if (!local && !previous.length) {
    return null
  }
  const title = t('aibo.external_pick', 'External brain for {{name}}', { name: person.name })
  return (
    <SecuritySurface>
      <Collapsible
        onOpenChange={(open) => {
          if (open && !busy && local) {
            void run('loading')
          }
        }}
      >
        <CollapsibleTrigger type="button" variant="row">
          <span className="flex min-w-0 items-center gap-2">
            <ChevronRight aria-hidden className="size-4 group-data-[state=open]:rotate-90" />
            <span className="truncate">
              {t('aibo.external_heading', 'Ask with an external brain')}
            </span>
            {!!previous.length && <Badge variant="compactMuted">{previous.length}</Badge>}
            {interrupted && (
              <Badge variant="compactOutline">
                {t('aibo.external_review_status', 'Check request')}
              </Badge>
            )}
            {running && (
              <Badge variant="compactOutline">
                {t('aibo.external_waiting', 'Waiting for a reply')}
              </Badge>
            )}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="min-w-0 space-y-3 pb-2 text-sm leading-relaxed wrap-anywhere">
            {local && (
              <>
                <p>
                  {t(
                    'aibo.external_about',
                    'Choose an approved program for a separate text request. Regular chats keep their current brain.'
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {!!list?.length && (
                    <Select
                      value={entry?.registrationId ?? ''}
                      disabled={!!running || !!busy || disabled}
                      onValueChange={(id) => {
                        const pick = list.find((item) => item.registrationId === id)
                        if (pick) {
                          void run('saving', pick)
                        }
                      }}
                    >
                      <SelectTrigger size="sm" aria-label={title} className="max-w-full min-w-0">
                        <SelectValue placeholder={title} />
                      </SelectTrigger>
                      <SecuritySurface>
                        <SelectContent position="popper">
                          {list.map((item) => (
                            <SelectItem key={item.registrationId} value={item.registrationId}>
                              <bdi>
                                {item.name} · {item.id}
                              </bdi>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </SecuritySurface>
                    </Select>
                  )}
                  {registrationId && (
                    <Button
                      type="button"
                      variant="ghost-inset"
                      size="sm"
                      disabled={!!running || !!busy || disabled}
                      onClick={() => void run('saving')}
                    >
                      {t('aibo.external_unlink', 'Disconnect')}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost-inset"
                    disabled={!!busy}
                    onClick={() => void run('loading')}
                  >
                    {busy === 'loading'
                      ? t('aibo.setup_external_reading', 'Reading registrations…')
                      : t('aibo.setup_external_refresh', 'Refresh list')}
                  </Button>
                </div>
                {list && registrationId && !entry && (
                  <DialogWarning>
                    {t(
                      'aibo.external_retired',
                      'This approval is missing. Choose a program again to send a new request.'
                    )}
                  </DialogWarning>
                )}
                {list?.length === 0 && (
                  <p>
                    {t(
                      'aibo.external_none',
                      'Register a program under Aibo settings → External brains on this computer.'
                    )}
                  </p>
                )}
                {interrupted && (
                  <InterruptedRequest
                    item={interrupted}
                    onClose={(edit) => {
                      if (acknowledge(target, interrupted) && edit) {
                        write(interrupted.input)
                      }
                    }}
                  />
                )}
                {!interrupted && (entry || input) && (
                  <>
                    <Label htmlFor={field}>
                      {t('aibo.external_ask', 'Request for {{name}}', { name: person.name })}
                    </Label>
                    <Textarea
                      id={field}
                      maxLength={maxDraftLength}
                      disabled={!!running || !!busy}
                      value={input}
                      onChange={(event) => write(event.target.value)}
                    />
                    {input.trim() && (
                      <div className="space-y-1 text-xs">
                        <p>{t('aibo.external_preview', 'Full text sent to the program')}</p>
                        <p
                          dir="auto"
                          className="scrollbar-sleek max-h-40 overflow-y-auto rounded-md border p-2 whitespace-pre-wrap select-text"
                        >
                          {recipientPrompt(input.trim(), person)}
                        </p>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">
                      {t(
                        'aibo.external_draft',
                        'Aibo sends only the text shown above. It saves the reply and a request excerpt as private sources in an Arcadia draft. You decide whether to approve it.'
                      )}
                    </p>
                    {!running && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={!entry || !!busy || disabled || !input.trim()}
                        onClick={() => void run('asking')}
                      >
                        {t('aibo.external_send', 'Review and send for a draft')}
                      </Button>
                    )}
                  </>
                )}
                {running && (
                  <Button type="button" size="sm" variant="outline" onClick={() => running.abort()}>
                    {t('aibo.external_stop', 'Stop request')}
                  </Button>
                )}
              </>
            )}
            {status && <ExternalFeedback status={status} />}
            {previous.length > 0 && (
              <ul className="scrollbar-sleek max-h-48 divide-y overflow-auto">
                {previous.map((note) => (
                  <li key={note.id}>
                    <Button
                      type="button"
                      variant="ghost-inset"
                      size="sm"
                      className="max-w-full"
                      disabled={!!busy}
                      onClick={() => openArea(area.id, 'arcadia', note.id)}
                    >
                      <span className="truncate">
                        {t('aibo.external_view', 'Open in Arcadia')} ·{' '}
                        {(note.draft ?? note.versions.at(-1))?.directReply?.request}
                      </span>
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </SecuritySurface>
  )
}
