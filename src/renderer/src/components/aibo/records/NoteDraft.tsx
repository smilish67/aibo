import { useId, useState } from 'react'
import { BookOpen, Check, Send } from 'lucide-react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { useAreas } from '../area-store'
import { Attachment, Citation, Field, FileChoice } from './controls'
import { LinkPicker, NoteLinks, type NoteNavigation } from './NoteLinks'
import { linkTarget, noteLinkLimit } from './note-links'
import { promoteDraft, type Note, type Draft, type RecordsViewProps } from './model'

function ReplyEvidence({ original }: { original: NonNullable<Draft['directReply']> }) {
  const t = useTranslate()
  const quoteId = useId()
  const [open, setOpen] = useState(false)
  return (
    <details
      className="space-y-2 rounded-md border p-3 text-xs"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        {t('aibo.direct_source', 'Request excerpt and original reply')}
      </summary>
      {open && (
        <>
          {original.attribution && <p dir="auto">{original.attribution}</p>}
          <dl className="space-y-3">
            <div className="space-y-1">
              <dt className="font-medium">{t('aibo.direct_review_request', 'Request excerpt')}</dt>
              <dd className="select-text whitespace-pre-wrap wrap-anywhere" dir="auto">
                {original.request}
              </dd>
              <dd className="text-muted-foreground">
                {t(
                  'aibo.direct_excerpt_scope',
                  'Up to 100 characters of your request. Role instructions and attachments are omitted.'
                )}
              </dd>
            </div>
            <div className="space-y-1">
              <dt id={quoteId} className="font-medium">
                {t('aibo.direct_review_quote', 'Original reply')}
              </dt>
              <dd>
                <blockquote
                  aria-labelledby={quoteId}
                  className="scrollbar-sleek max-h-56 overflow-auto border-s-2 ps-3 text-sm leading-6 whitespace-pre-wrap wrap-anywhere select-text"
                  dir="auto"
                  tabIndex={0}
                >
                  {original.quote}
                </blockquote>
              </dd>
            </div>
          </dl>
          <p className="text-muted-foreground">
            {t(
              'aibo.direct_source_scope',
              'The excerpt and original reply stay private after approval. Check your own text before sharing.'
            )}
          </p>
        </>
      )}
    </details>
  )
}

function NoteSaveStatus({ editing = false }: { editing?: boolean }) {
  const t = useTranslate()
  const failed = useAreas((s) => !!s.error || s.conflict)
  const pending = useAreas((s) => s.pending)
  const showSaving = useDeferredPending(pending)
  if (failed) {
    return (
      <p role="alert" className="text-xs text-destructive">
        {t(
          'aibo.note_save_unconfirmed',
          'Couldn’t confirm the save. Check the area’s save status before closing.'
        )}
      </p>
    )
  }
  if (pending) {
    if (!showSaving) {
      return null
    }
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {t('aibo.web_clip_saving', 'Saving changes…')}
      </p>
    )
  }
  return editing ? (
    <p role="status" className="text-xs text-muted-foreground">
      {t('aibo.note_draft_autosave', 'Draft saved. Changes save automatically.')}
    </p>
  ) : null
}

export function NoteText({
  draft,
  view,
  navigation,
  showTitle = true
}: {
  draft: Draft
  view: RecordsViewProps
  navigation?: NoteNavigation
  showTitle?: boolean
}) {
  const t = useTranslate()
  return (
    <div className="space-y-3">
      <NoteSaveStatus />
      {showTitle && (
        <h2 className="select-text text-xl font-semibold break-words">{draft.title}</h2>
      )}
      <p className="select-text text-sm leading-6 whitespace-pre-wrap break-words">{draft.body}</p>
      <h3 className="text-xs font-semibold text-muted-foreground">
        {t('aibo.evidence_5d00ad', 'Evidence')}
      </h3>
      {draft.citation && (
        <p className="select-text text-sm whitespace-pre-wrap break-words">{draft.citation}</p>
      )}
      {draft.directReply && <ReplyEvidence original={draft.directReply} />}
      {draft.source && <Citation source={draft.source} view={view} />}
      {draft.file && <Attachment file={draft.file} view={view} />}
      {navigation && <NoteLinks navigation={navigation} links={draft.links} />}
    </div>
  )
}

export function EditDraft({
  note,
  draft,
  view,
  navigation,
  save,
  onCancel
}: {
  note: Note
  draft: Draft
  view: RecordsViewProps
  navigation: NoteNavigation
  save: (item: Note) => void
  onCancel: () => void
}) {
  const t = useTranslate()
  const [confirming, confirm] = useState(false)
  const waitingForSave = useAreas((s) => s.pending || !!s.error || s.conflict)
  const links = draft.links ?? []
  const validLinks =
    links.length <= noteLinkLimit &&
    new Set(links.map((link) => link.noteId)).size === links.length &&
    links.every((link) => linkTarget(navigation.notes, note.id, link))
  const invalidLinks = !validLinks && (
    <p role="alert" className="text-xs text-destructive">
      {t('aibo.note_link_invalid', 'Remove unavailable or duplicate links before approving.')}
    </p>
  )
  const ready =
    validLinks &&
    Boolean(draft.title.trim() && draft.body.trim() && (draft.citation.trim() || draft.source))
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
        <NoteText draft={draft} view={view} navigation={navigation} />
        {invalidLinks}
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => confirm(false)}>
            {t('aibo.back_to_editing_13cb82', 'Back to editing')}
          </Button>
          <Button
            size="sm"
            disabled={!ready || waitingForSave}
            onClick={() => save(promoteDraft(note, Date.now()))}
          >
            <Check />
            {t('aibo.approve_as_is_cde7fc', 'Approve as is')}
          </Button>
        </div>
      </>
    )
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="compactMuted">{t('aibo.draft_d9aaeb', 'Draft')}</Badge>
        {draft.directReply && (
          <Badge variant="compactMuted">{t('aibo.direct_private', 'Private source')}</Badge>
        )}
        {note.versions.length > 0 && (
          <>
            <Button
              type="button"
              variant="ghost-muted-inset"
              size="xs"
              onClick={(event) =>
                navigation.open(
                  { noteId: note.id, version: note.versions.length },
                  event.currentTarget
                )
              }
            >
              <BookOpen />
              {t('aibo.note_link_read', 'View approved version {{version}}', {
                version: note.versions.length
              })}
            </Button>
            <Button size="xs" className="ml-auto" variant="ghost" onClick={onCancel}>
              {t('aibo.cancel_edits_b53a49', 'Cancel edits')}
            </Button>
          </>
        )}
      </div>
      <NoteSaveStatus editing />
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
      {draft.directReply && <ReplyEvidence original={draft.directReply} />}
      {draft.source && <Citation source={draft.source} view={view} />}
      <div className="flex flex-wrap items-center gap-2">
        <LinkPicker
          navigation={navigation}
          links={links}
          onAdd={(link) => change({ links: [...links, link] })}
        />
        <FileChoice value={draft.file} files={view.files} onChange={(file) => change({ file })} />
        {draft.file && <Attachment file={draft.file} view={view} />}
      </div>
      <NoteLinks
        navigation={navigation}
        links={links}
        onRemove={(index) => {
          const remaining = links.filter((_, position) => position !== index)
          change({ links: remaining.length ? remaining : undefined })
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        {invalidLinks || (
          <p className="text-xs text-muted-foreground">
            {ready
              ? t(
                  'aibo.this_stays_a_draft_until_0ca95f',
                  'This stays a draft until you approve it.'
                )
              : t(
                  'aibo.add_a_title_content_and_ab2c0c',
                  'Add a title, content, and evidence before approving.'
                )}
          </p>
        )}
        <Button size="sm" disabled={!ready} onClick={() => confirm(true)}>
          {t('aibo.review_and_approve_641982', 'Review and approve')}
        </Button>
      </div>
      {!draft.directReply && (
        <>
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
          <p className="text-xs text-muted-foreground">
            {t(
              'aibo.draft_review_scope',
              'Review opens an unsent request in Sessions. Check its contents and choose a recipient before sending.'
            )}
          </p>
        </>
      )}
    </>
  )
}
