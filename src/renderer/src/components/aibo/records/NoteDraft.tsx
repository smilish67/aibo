import { useState } from 'react'
import { Check, Send } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { Attachment, Citation, Field, FileChoice } from './controls'
import { promoteDraft, type Note, type Draft, type RecordsViewProps } from './model'

export function NoteText({ draft, view }: { draft: Draft; view: RecordsViewProps }) {
  const t = useTranslate()
  return (
    <div className="space-y-3">
      <h2 className="select-text text-xl font-semibold break-words">{draft.title}</h2>
      <p className="select-text text-sm leading-6 whitespace-pre-wrap break-words">{draft.body}</p>
      <h3 className="text-xs font-semibold text-muted-foreground">
        {t('aibo.evidence_5d00ad', 'Evidence')}
      </h3>
      {draft.citation && (
        <p className="select-text text-sm whitespace-pre-wrap break-words">{draft.citation}</p>
      )}
      {draft.source && <Citation source={draft.source} view={view} />}
      {draft.file && <Attachment file={draft.file} view={view} />}
    </div>
  )
}

export function EditDraft({
  note,
  draft,
  view,
  save,
  onCancel
}: {
  note: Note
  draft: Draft
  view: RecordsViewProps
  save: (item: Note) => void
  onCancel: () => void
}) {
  const t = useTranslate()
  const [confirming, confirm] = useState(false)
  const ready = Boolean(
    draft.title.trim() && draft.body.trim() && (draft.citation.trim() || draft.source)
  )
  function change(patch: Partial<Draft>) {
    save({ ...note, draft: { ...draft, ...patch } })
  }
  if (confirming) {
    return (
      <>
        <p className="text-sm text-muted-foreground">
          {t(
            'aibo.youre_about_to_approve_version_057a23',
            'You’re about to approve version {{value0}}. Earlier versions will be preserved.',
            { value0: note.versions.length + 1 }
          )}
        </p>
        <NoteText draft={draft} view={view} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => confirm(false)}>
            {t('aibo.back_to_editing_13cb82', 'Back to editing')}
          </Button>
          <Button size="sm" disabled={!ready} onClick={() => save(promoteDraft(note, Date.now()))}>
            <Check />
            {t('aibo.approve_as_is_cde7fc', 'Approve as is')}
          </Button>
        </div>
      </>
    )
  }
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <Badge variant="compactMuted">{t('aibo.draft_d9aaeb', 'Draft')}</Badge>
        {note.versions.length > 0 && (
          <Button size="xs" variant="ghost" onClick={onCancel}>
            {t('aibo.cancel_edits_b53a49', 'Cancel edits')}
          </Button>
        )}
      </div>
      <Field label={t('aibo.heading_078b3a', 'Heading')}>
        <Input
          variant="name"
          value={draft.title}
          placeholder={t(
            'aibo.what_decision_or_reference_are_f5b6b8',
            'What decision or reference are you recording?'
          )}
          maxLength={300}
          onChange={(e) => change({ title: e.target.value })}
        />
      </Field>
      <Field label={t('aibo.content_8a0c65', 'Content')}>
        <Textarea
          rows={7}
          aria-label={t('aibo.content_8a0c65', 'Content')}
          value={draft.body}
          placeholder={t(
            'aibo.describe_the_decision_and_why_9cd859',
            'Describe the decision and why you made it.'
          )}
          onChange={(e) => change({ body: e.target.value })}
        />
      </Field>
      <Field label={t('aibo.evidence_and_sources_9e334e', 'Evidence and sources')}>
        <Textarea
          rows={3}
          aria-label={t('aibo.evidence_and_sources_9e334e', 'Evidence and sources')}
          value={draft.citation}
          placeholder={t(
            'aibo.quote_location_in_the_source_e6b6ea',
            'Quote, location in the source, and version'
          )}
          onChange={(e) => change({ citation: e.target.value })}
        />
      </Field>
      {draft.source && <Citation source={draft.source} view={view} />}
      <div className="flex flex-wrap gap-2">
        <FileChoice value={draft.file} files={view.files} onChange={(file) => change({ file })} />
        {draft.file && <Attachment file={draft.file} view={view} />}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">
          {ready
            ? t('aibo.this_stays_a_draft_until_0ca95f', 'This stays a draft until you approve it.')
            : t(
                'aibo.add_a_title_content_and_ab2c0c',
                'Add a title, content, and evidence before approving.'
              )}
        </p>
        <Button size="sm" disabled={!ready} onClick={() => confirm(true)}>
          {t('aibo.review_and_approve_641982', 'Review and approve')}
        </Button>
      </div>
      <Button
        size="xs"
        variant="outline"
        disabled={!draft.body.trim()}
        onClick={() =>
          view.onRequest(
            [
              `‘${draft.title}’ 기록의 근거를 검토해 줘.`,
              draft.body,
              draft.citation,
              draft.source?.quote
            ]
              .filter(Boolean)
              .join('\n')
          )
        }
      >
        <Send />
        {t('aibo.ask_aibo_to_review_dea4d7', 'Ask Aibo to review')}
      </Button>
    </>
  )
}
