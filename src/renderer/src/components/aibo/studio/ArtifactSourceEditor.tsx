import { CodeXml, Copy, Play } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { SecuritySurface } from '@/components/ui/security-surface'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'

import { artifactPrompt, saveVersion, validSource, type Artifact } from './artifact'
import { versionLabel, type Draft } from './AppLibrary'

export function ArtifactSourceEditor({
  draft,
  current,
  change
}: {
  draft: Draft
  current?: Artifact
  change: (next: Draft) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { preview } = draft
  return (
    <div className="flex min-h-0 min-w-0 flex-col border-b @3xl/studio:border-r @3xl/studio:border-b">
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs">
        <CodeXml className="size-4 text-muted-foreground" />
        {t('aibo.html_9f738c', 'HTML')}
        {current && (
          <Select
            value={draft.selected ?? ''}
            onValueChange={(id) => {
              const version = current.versions.find((v) => v.id === id)
              if (version) {
                change({ ...draft, html: version.html, selected: id, preview: undefined })
              }
            }}
          >
            <SelectTrigger
              size="xs"
              aria-label={t('aibo.select_a_previous_version_8d892e', 'Select a previous version')}
            >
              <SelectValue placeholder={t('aibo.version_history_517c0d', 'Version history')} />
            </SelectTrigger>
            <SelectContent>
              {current.versions.map((v, index) => (
                <SelectItem key={v.id} value={v.id}>
                  {index === 0 && <>{t('aibo.current_473237', 'Current ·')} </>}
                  {versionLabel(v.createdAt)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          className="ml-auto"
          disabled={!navigator.clipboard}
          variant="ghost"
          size="xs"
          onClick={() =>
            void navigator.clipboard
              .writeText(artifactPrompt(''))
              .then(() =>
                toast.success(
                  t(
                    'aibo.app_creation_instructions_copied_1395b1',
                    'App creation instructions copied.'
                  )
                )
              )
              .catch(() =>
                toast.error(
                  t('aibo.couldnt_copy_the_instructions_e552c3', 'Couldn’t copy the instructions.')
                )
              )
          }
        >
          <Copy />
          {t('aibo.copy_instructions_a326df', 'Copy instructions')}
        </Button>
      </div>
      <div className="min-h-0 flex-1 bg-editor-surface px-1 py-2">
        <Textarea
          variant="cell"
          aria-label={t('aibo.app_html_9342f8', 'App HTML')}
          autoComplete="off"
          spellCheck={false}
          value={draft.html}
          onChange={(event) => change({ ...draft, html: event.target.value, selected: undefined })}
        />
      </div>
      <SecuritySurface>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2">
          <span className="text-xs text-muted-foreground">
            {t('aibo.review_the_code_before_running_654553', 'Review the code before running it.')}
          </span>
          <Button
            size="toolbar"
            variant="outline"
            disabled={!validSource(draft.html)}
            onClick={() =>
              change({ ...draft, preview: saveVersion(undefined, draft.title, draft.html) })
            }
          >
            <Play />
            {preview
              ? t('aibo.run_again_689760', 'Run again')
              : t('aibo.preview_417a33', 'Preview')}
          </Button>
        </div>
      </SecuritySurface>
    </div>
  )
}
