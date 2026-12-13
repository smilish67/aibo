import { useId, useLayoutEffect, useRef, useState } from 'react'
import { BookOpen, NotebookPen } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { maxReplyLength } from '../../../../../shared/aibo/companion'
import { currentWorkspaceId, matchWorkspace, useCatalog, workspaceCatalog } from '../area-catalog'
import { openArea, useNavigation, workspaceArea } from '../area-navigation'
import { matchesArea, useAreas } from '../area-store'
import {
  directReplyId,
  DirectReplyUnconfirmed,
  readDirectReply,
  saveDirectReply,
  type DirectReply
} from './direct-reply'
import { dispatchStatus, latestInChat, type DispatchRef } from './open-dispatch'
import { SessionProblem } from './session-html'

const titleLimit = 300

type Draft = {
  source: DispatchRef
  review: DirectReply
  title: string
  body: string
}

// A note may be present in memory before the write succeeds. Never navigate on that alone.
function openNote({ area, profileId }: DispatchRef, noteId: string) {
  const state = useAppStore.getState()
  const data = useAreas.getState()
  const matches = data.areas.filter((a) => a.id === area.id)
  const current = matches[0]
  const workspace = matchWorkspace(
    workspaceCatalog(state),
    currentWorkspaceId(state),
    state.activeWorkspaceExecutionHostId
  )
  if (
    !profileId ||
    state.orcaProfileSwitching ||
    state.activeOrcaProfileId !== profileId ||
    !state.workspaceSessionReady ||
    state.activeView !== 'terminal' ||
    state.activePendingCreationId ||
    data.profileId !== profileId ||
    !data.ready ||
    data.pending ||
    data.error ||
    data.conflict ||
    matches.length !== 1 ||
    !current ||
    current.archived ||
    current.binding !== area.binding ||
    current.projectId !== area.projectId ||
    current.instance !== area.instance ||
    !workspace ||
    !matchesArea(current, workspace) ||
    current.records.notes.filter((note) => note.id === noteId).length !== 1
  ) {
    return false
  }
  const tab = selectActiveTabForWorktree(state, workspace.id)
  const visible = workspaceArea(
    data.areas,
    workspace,
    tab?.contentType === 'aibo' ? tab.entityId : undefined,
    useNavigation.getState().selected[workspace.key]
  )
  if (visible !== current) {
    return false
  }
  openArea(area.id, 'arcadia', noteId)
  return true
}

export function DirectReplyReview(source: DispatchRef) {
  const { area, viewer, row, profileId } = source
  if (
    !profileId ||
    area.archived ||
    viewer.id !== area.id ||
    !row.directLabel ||
    !row.clientMessageId ||
    !row.personId ||
    row.origin ||
    row.setup ||
    row.groupId
  ) {
    return null
  }
  return <ReplyAction {...source} />
}

function ReplyAction(source: DispatchRef) {
  const t = useTranslate()
  const id = useId()
  const { area, row, profileId } = source
  const { links } = useCatalog()
  const data = useAreas()
  const active = useAppStore(
    (s) => s.activeOrcaProfileId === profileId && !s.orcaProfileSwitching && s.workspaceSessionReady
  )
  const profile = useAppStore((s) => s.orcaProfiles.find((p) => p.id === profileId)?.name)
  const status = useAppStore((s) => dispatchStatus(s, links, data.areas, area, row))
  const [draft, setDraft] = useState<Draft>()
  const [phase, setPhase] = useState<'read' | 'save'>()
  const [error, setError] = useState<string>()
  const job = useRef<AbortController | null>(null)
  const noteId = directReplyId(source)
  const matches = area.records.notes.filter((note) => note.id === noteId)
  const existing = matches.length > 0
  const available = latestInChat(area, row) && (status === 'open' || status === 'done')
  const visible = active && data.ready && data.profileId === profileId
  const blocked = !!data.error || data.conflict
  const note = !blocked && !data.pending && matches.length === 1 ? matches[0] : undefined
  const saving = phase === 'save'
  const changed = t(
    'aibo.direct_review_changed',
    'The reply or destination changed. Close this review and check the original chat.'
  )
  const uncertain = t(
    'aibo.web_clip_unconfirmed',
    'Couldn’t confirm the save. Close this dialog and check Arcadia and any area save errors before trying again.'
  )
  const stale =
    draft &&
    (!available ||
      blocked ||
      existing ||
      row !== draft.source.row ||
      area.title !== draft.source.area.title ||
      area.project !== draft.source.area.project)
  const problem = error ?? (!saving && stale ? changed : undefined)
  const canSave = !phase && !problem && !data.pending && !!draft?.title.trim()

  useLayoutEffect(
    () => () => {
      job.current?.abort()
      job.current = null
      setPhase(undefined)
      setDraft(undefined)
      setError(undefined)
    },
    [noteId, visible]
  )

  function read() {
    if (job.current || draft || existing || !available || blocked || data.pending) {
      return
    }
    const request = new AbortController()
    job.current = request
    setPhase('read')
    setError(undefined)
    void readDirectReply(source, request.signal).then(
      (review) => {
        if (request.signal.aborted) {
          return
        }
        job.current = null
        setPhase(undefined)
        if (review.profileId !== profileId || review.noteId !== noteId) {
          toast.error(changed)
          return
        }
        setDraft({ source, review, title: review.title, body: '' })
      },
      (reason: unknown) => {
        if (!request.signal.aborted) {
          job.current = null
          setPhase(undefined)
          toast.error(
            reason instanceof SessionProblem
              ? reason.message
              : t('aibo.assign_read_error', 'Could not load this reply. Check the original chat.')
          )
        }
      }
    )
  }

  function save() {
    if (job.current || !draft || !canSave) {
      return
    }
    const request = new AbortController()
    job.current = request
    setPhase('save')
    const edits = { title: draft.title, body: draft.body }
    void saveDirectReply(draft.source, draft.review, edits, request.signal)
      .then((savedId) => {
        if (request.signal.aborted) {
          return
        }
        if (savedId !== noteId || !openNote(draft.source, savedId)) {
          setError(uncertain)
        } else {
          setDraft(undefined)
        }
      })
      .catch((reason: unknown) => {
        if (!request.signal.aborted) {
          setError(
            reason instanceof SessionProblem && !(reason instanceof DirectReplyUnconfirmed)
              ? reason.message || changed
              : uncertain
          )
        }
      })
      .finally(() => {
        if (job.current === request) {
          job.current = null
          setPhase(undefined)
        }
      })
  }

  if (!visible || (!available && !existing && !draft && !phase)) {
    return null
  }

  let openLabel = t('aibo.direct_review_open', 'Open in Arcadia')
  if (note?.draft) {
    openLabel = t('aibo.performer_note_open', 'Open draft')
  } else if (note?.versions.length) {
    openLabel = t('aibo.note_task_open', 'Open approved version {{version}}', {
      version: note.versions.length
    })
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="ml-auto"
        size="xs"
        disabled={!!phase || !!draft || blocked || data.pending}
        onClick={() => {
          if (!existing) {
            read()
          } else if (!openNote(source, noteId)) {
            toast.error(changed)
          }
        }}
      >
        {existing ? <BookOpen /> : <NotebookPen />}
        {phase === 'read'
          ? t('aibo.assign_reading', 'Reading…')
          : existing
            ? openLabel
            : t('aibo.direct_review_create', 'Draft from reply')}
      </Button>
      {!draft && (blocked || (existing && data.pending)) && (
        <span role="status">
          {blocked
            ? t('aibo.direct_review_storage', 'Check the area save error in Arcadia.')
            : t('aibo.web_clip_saving', 'Saving changes…')}
        </span>
      )}
      {draft && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !saving) {
              setDraft(undefined)
              setError(undefined)
            }
          }}
        >
          <DialogContent
            size="review"
            surface="security"
            className="h-auto"
            scrollable
            busy={saving}
            initialFocus="cancel"
          >
            <DialogHeader>
              <DialogTitle>{t('aibo.direct_review_title', 'Review colleague reply')}</DialogTitle>
              <DialogDescription>
                {t(
                  'aibo.direct_review_description',
                  'Save a private draft in Arcadia. Your summary becomes the note’s content. If you leave it blank, add it before approval.'
                )}
              </DialogDescription>
            </DialogHeader>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs wrap-anywhere">
              <dt>{t('aibo.direct_review_profile', 'Profile')}</dt>
              <dd>
                <bdi>{profile || profileId}</bdi>
              </dd>
              <dt>{t('aibo.area_2e6320', 'Area')}</dt>
              <dd>
                <bdi>{draft.source.area.project}</bdi> / <bdi>{draft.source.area.title}</bdi>
              </dd>
              <dt>{t('aibo.direct_review_request', 'Request excerpt')}</dt>
              <dd className="space-y-1">
                <p className="select-text" dir="auto">
                  {draft.review.request}
                </p>
                <p className="text-muted-foreground">
                  {t(
                    'aibo.direct_excerpt_scope',
                    'Up to 100 characters of your request. Role instructions and attachments are omitted.'
                  )}
                </p>
              </dd>
              <dt>{t('aibo.knowledge_citation', 'Evidence')}</dt>
              <dd className="select-text whitespace-pre-wrap">
                <bdi>{draft.review.citation}</bdi>
              </dd>
            </dl>
            <div className="space-y-1.5">
              <p className="text-xs font-medium" id={`${id}-quote`}>
                {t('aibo.direct_review_quote', 'Original reply')}
              </p>
              <blockquote
                aria-labelledby={`${id}-quote`}
                dir="auto"
                tabIndex={0}
                className="scrollbar-sleek max-h-28 overflow-y-auto rounded-md bg-muted p-3 text-xs select-text whitespace-pre-wrap wrap-anywhere"
              >
                {draft.review.quote}
              </blockquote>
            </div>
            <div className="space-y-1.5">
              <Label variant="dialog-field" htmlFor={`${id}-title`}>
                {t('aibo.performer_note_heading', 'Title')}
              </Label>
              <Input
                id={`${id}-title`}
                value={draft.title}
                maxLength={titleLimit}
                autoComplete="off"
                required
                readOnly={saving || !!problem}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label variant="dialog-field" htmlFor={`${id}-body`}>
                {t('aibo.direct_review_body', 'Summary (optional)')}
              </Label>
              <Textarea
                id={`${id}-body`}
                rows={5}
                className="min-h-24 max-h-56"
                value={draft.body}
                maxLength={maxReplyLength}
                readOnly={saving || !!problem}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              />
            </div>
            {problem && <DialogError>{problem}</DialogError>}
            <DialogFooter>
              <DialogCancel>{t('aibo.assign_cancel', 'Cancel')}</DialogCancel>
              <Button type="button" size="sm" disabled={!canSave} onClick={save}>
                {saving
                  ? t('aibo.web_clip_saving', 'Saving changes…')
                  : t('aibo.assign_note', 'Save as an Arcadia draft')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
