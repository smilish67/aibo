// @protected-copy scope=file
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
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
  checked,
  onCheck,
  canConfirm
}: Props) {
  const t = useTranslate()
  const previewId = useId()
  const label = t('aibo.copies_confirm', 'Include these paths in this chat')
  return (
    <>
      {files === '' ? (
        <DialogError>
          {t('aibo.copies_changed', 'Check the local workspace, colleague and copied files again.')}
        </DialogError>
      ) : files ? (
        <section className="space-y-2 text-xs">
          <p className="scrollbar-sleek max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 select-text">
            {files}
          </p>
          <p className="text-muted-foreground">
            {t(
              'aibo.copies_notice',
              'The agent may need permission to open these files. Paths and file contents it reads may reach its provider.'
            )}
          </p>
          <label className="flex gap-2 items-center">
            <Checkbox
              aria-label={label}
              checked={checked}
              disabled={blocked || !canConfirm}
              onCheckedChange={(value) => onCheck(value === true)}
            />
            {label}
          </label>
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
