import { diffLines } from 'diff'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { originalRefs, type FilePlan } from './attachment-plan'
import { linkedChannel } from './impact'
import { newId, type RecordsViewProps, type Source, type Watch } from './model'

type Props = {
  view: RecordsViewProps
  source: Source
  watch: Watch
  onWatch: (watch: Watch) => void
  plan?: FilePlan
}

function LineChanges({ before, after }: { before: string; after: string }) {
  const t = useTranslate()
  const rows = useMemo(() => {
    const parts = diffLines(before, after, { maxEditLength: 500, timeout: 25 })
    return parts
      ?.filter((p) => p.added || p.removed)
      .flatMap((p) =>
        p.value
          .trimEnd()
          .split('\n')
          .slice(0, 9)
          .map(
            (line) => (p.added ? '+ ' : '− ') + line.slice(0, 200) + (line.length > 200 ? '…' : '')
          )
      )
      .slice(0, 9)
  }, [before, after])
  if (!rows) {
    return (
      <p>
        {t(
          'aibo.attachment_large',
          'Too many differences to preview. Open the files to compare them.'
        )}
      </p>
    )
  }
  if (!rows.length) {
    return <p>{t('aibo.attachment_same', 'The extracted text is identical.')}</p>
  }
  return (
    <details>
      <summary className="cursor-pointer font-medium">
        {t('aibo.attachment_lines', 'Preview changed lines')}
      </summary>
      <pre className="mt-1 select-text rounded bg-muted p-2 whitespace-pre-wrap break-words">
        {rows.slice(0, 8).join('\n')}
        {rows.length > 8 ? '\n…' : ''}
      </pre>
    </details>
  )
}

function FileStatus({ plan, view }: { plan: FilePlan; view: RecordsViewProps }) {
  const t = useTranslate()
  if (plan.issue) {
    return (
      <p>
        {plan.issue === 'limit'
          ? t('aibo.attachment_many', 'More than 12 files. Review them manually.')
          : t(
              'aibo.attachment_scope',
              'Cannot verify the original post and its files in this area. Check the channel.'
            )}
      </p>
    )
  }
  const states = {
    missing: t('aibo.attachment_missing', 'Copy unavailable'),
    unsupported: t('aibo.attachment_type', 'Unsupported format'),
    limit: t('aibo.attachment_limit', 'Reading limit reached'),
    unreadable: t('aibo.attachment_invalid', 'Could not extract text'),
    pending: t('aibo.attachment_pending', 'Reading…'),
    read: t('aibo.attachment_read', 'Text extracted')
  }
  const [first, second] = plan.attachments
  const incomplete = plan.attachments.some((item) => item.reading?.state !== 'read')
  return (
    <div className="space-y-1">
      {plan.attachments.map(({ ref, file, reply, reading }, i) => (
        <div className="flex items-center gap-2" key={JSON.stringify([ref.id, i])}>
          <span className="shrink-0 text-muted-foreground">
            {reply === undefined
              ? t('aibo.attachment_before', 'Original')
              : t('aibo.attachment_after', 'Reply')}
          </span>
          <Button
            variant="link-quiet"
            size="xs"
            className="min-w-0"
            disabled={!file}
            onClick={() => file && view.onFile(file.id)}
          >
            <span className="truncate">{ref.title}</span>
          </Button>
          <span className="ml-auto shrink-0 text-muted-foreground">
            {states[reading?.state ?? 'pending']}
          </span>
        </div>
      ))}
      {incomplete && (
        <p>
          {t(
            'aibo.attachment_partial',
            'File comparison is paused until all files can be read. No file text was sent for this comparison.'
          )}
        </p>
      )}
      {plan.attachments.length === 2 &&
        first.reply === undefined &&
        second.reply !== undefined &&
        first.reading?.state === 'read' &&
        second.reading?.state === 'read' && (
          <LineChanges before={first.reading.text} after={second.reading.text} />
        )}
    </div>
  )
}

export function AttachmentReview({ view, source, watch, onWatch, plan }: Props) {
  const t = useTranslate()
  const { files, auto } = watch
  const channel = linkedChannel(view.channels, view.areaId, source)
  const thread = channel?.threads.find((row) => row.id === source.id)
  const original = thread ? originalRefs(thread, source.replyCount ?? 0) : []
  const allowed =
    !!channel &&
    !!thread &&
    thread.replies.length >= (source.replyCount ?? 0) &&
    original.length <= 12 &&
    original.every(([area]) => area === view.areaId)
  const readLabel = t('aibo.attachment_compare', 'Compare attachment contents')
  const sendLabel = t('aibo.attachment_share', 'Include file text in model requests')
  function change(enabled: boolean) {
    if (enabled && channel && thread && allowed) {
      onWatch({
        ...watch,
        files: {
          area: view.areaId,
          channel: channel.id,
          thread: thread.id,
          original,
          token: newId()
        }
      })
    } else if (!enabled) {
      onWatch({
        ...watch,
        files: undefined,
        auto: auto?.sendFiles ? { ...auto, sendFiles: undefined, comparison: undefined } : auto
      })
    }
  }
  return (
    <div className="space-y-2 border-t pt-2 text-xs leading-relaxed">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{readLabel}</span>
        <Switch
          size="compact"
          aria-label={readLabel}
          disabled={!files && !allowed}
          checked={!!files}
          onCheckedChange={change}
        />
      </div>
      <p className="text-muted-foreground">
        {!allowed
          ? t(
              'aibo.attachment_unlinked',
              'Check the post, area and original attachments. Up to 12 files from this area are supported.'
            )
          : t(
              'aibo.attachment_local',
              'Read copies in this area on this device. Compare text in the original post and new replies, including PDF, DOCX, HWPX, PPTX and XLSX. Images are not read.'
            )}
      </p>
      {files && auto && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{sendLabel}</span>
            <Switch
              size="compact"
              aria-label={sendLabel}
              checked={auto.sendFiles === files.token}
              disabled={!allowed && auto.sendFiles !== files.token}
              onCheckedChange={(value) =>
                onWatch({
                  ...watch,
                  auto: {
                    ...auto,
                    sendFiles: value ? files.token : undefined,
                    comparison: undefined
                  }
                })
              }
            />
          </div>
          <p className="text-muted-foreground">
            {t(
              'aibo.attachment_consent',
              'When enabled, the local server receives all extracted text for the original and new files on this post, including future replies. Saved model explanations may quote it.'
            )}
          </p>
        </>
      )}
      {plan && <FileStatus view={view} plan={plan} />}
    </div>
  )
}
