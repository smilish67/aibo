// @protected-copy scope=file
import { useId } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogError } from '@/components/ui/dialog-parts'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { WorkspaceLink } from '../area-catalog'
import type { Colleague } from '../colleagues/model'
import type { Area } from '../area-store'
import type { SharedChannels } from '../records/model'
import { KnowledgePicker } from '../knowledge/KnowledgePicker'
import { RecordHints } from './RecordHints'

type Props = {
  area: Area
  person: Colleague
  workspace: WorkspaceLink
  channels: SharedChannels
  text: string
  blocked: boolean
  changed: boolean
  knowledgeKeys: string[]
  onChange: (keys: string[]) => void
  prompt?: string
  files?: string
  pathCount: number
  checked: boolean
  onCheck: (checked: boolean) => void
  canConfirm: boolean
}

export function GuideAttachments({
  area,
  person,
  workspace,
  channels,
  text,
  blocked,
  changed,
  knowledgeKeys,
  onChange,
  prompt,
  files,
  pathCount,
  checked,
  onCheck,
  canConfirm
}: Props) {
  const t = useTranslate()
  const previewId = useId()
  const pathStatusId = useId()
  const label = t('aibo.copies_confirm', 'Include these paths in this chat')
  return (
    <>
      {files === '' ? (
        <DialogError>
          {t('aibo.copies_changed', 'Check the local workspace, colleague and copied files again.')}
        </DialogError>
      ) : files ? (
        <section className="space-y-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Label variant="dialog" className="cursor-pointer">
              <Checkbox
                aria-label={label}
                aria-describedby={pathStatusId}
                checked={checked}
                disabled={blocked || !canConfirm}
                onCheckedChange={(value) => onCheck(value === true)}
              />
              {label}
            </Label>
            <Badge
              id={pathStatusId}
              role="status"
              variant={checked ? 'compactOutline' : 'compactMuted'}
            >
              {checked
                ? t('aibo.copies_included', 'Included in request ({{count}})', { count: pathCount })
                : t('aibo.copies_excluded', 'Excluded from request ({{count}})', {
                    count: pathCount
                  })}
            </Badge>
          </div>
          <p
            tabIndex={0}
            className={cn(
              'scrollbar-sleek max-h-36 overflow-y-auto rounded-md border p-2 font-mono select-text whitespace-pre-wrap wrap-anywhere focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              checked ? 'bg-muted' : 'text-muted-foreground'
            )}
          >
            {files}
          </p>
          <p className="text-muted-foreground">
            {t(
              'aibo.copies_notice',
              'The agent may need permission to open these files. Paths and file contents it reads may reach its provider.'
            )}
          </p>
        </section>
      ) : null}
      {changed ? (
        <div className="space-y-2">
          <DialogError>
            {t(
              'aibo.knowledge_chat_changed',
              'The destination changed. Remove the attachments and select them again for this chat.'
            )}
          </DialogError>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={blocked}
            onClick={() => onChange([])}
          >
            {t('aibo.knowledge_clear_chat', 'Clear attachments')}
          </Button>
        </div>
      ) : (
        <>
          <RecordHints
            key={JSON.stringify([area.id, person.id])}
            text={text}
            area={area}
            person={person}
            workspace={workspace}
            channels={channels}
            value={knowledgeKeys}
            onChange={onChange}
            disabled={blocked}
          />
          <KnowledgePicker
            area={area}
            personId={person.id}
            channels={channels}
            value={knowledgeKeys}
            query={text}
            disabled={blocked}
            onChange={onChange}
          />
        </>
      )}
      {prompt && (
        <details className="min-w-0 text-xs">
          <summary
            id={previewId}
            className="cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {t('aibo.knowledge_preview', 'Review full request ({{length}} / 12,000)', {
              length: prompt.length
            })}
          </summary>
          <div
            role="region"
            aria-labelledby={previewId}
            tabIndex={0}
            className="scrollbar-sleek mt-2 max-h-52 overflow-y-auto rounded-md bg-muted p-3 select-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <p className="whitespace-pre-wrap wrap-anywhere">{prompt}</p>
          </div>
        </details>
      )}
    </>
  )
}
