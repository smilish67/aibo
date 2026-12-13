import { useId, useLayoutEffect, useRef, useState } from 'react'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import { BookOpen, Loader2 } from 'lucide-react'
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
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import {
  maxReplyLength,
  type CompanionBridge,
  type CompanionState
} from '../../../../../shared/aibo/companion'
import { checkAreaWrites, updateArea, useAreas, type Area } from '../area-store'
import { openArea } from '../area-navigation'
import type { Note } from '../records/model'

type Props = { area: Area; bridge: CompanionBridge; state: CompanionState }
type Scope = Props & { profile: string }
type Review = { id: string; original: string; title: string; body: string; citation: string }

function completed(state: CompanionState) {
  const { activity, hasReply } = state.face
  return state.phase === 'connected' && hasReply && (activity === 'ready' || activity === 'idle')
}

function currentArea({ area, profile }: Scope) {
  const store = useAreas.getState()
  const app = useAppStore.getState()
  if (
    !store.ready ||
    store.conflict ||
    store.error ||
    app.orcaProfileSwitching ||
    app.activeOrcaProfileId !== profile ||
    store.profileId !== profile
  ) {
    return
  }
  const [row, duplicate] = store.areas.filter((item) => item.id === area.id)
  return row &&
    !duplicate &&
    !row.archived &&
    row.projectId === area.projectId &&
    row.binding === area.binding &&
    row.instance === area.instance &&
    row.title === area.title &&
    row.project === area.project
    ? row
    : undefined
}

// The native view may change visibility between reads. Only compare revisions within one read.
async function latestReply(scope: Scope, signal: AbortSignal) {
  const { bridge } = scope
  if (!currentArea(scope) || !completed(scope.state)) {
    return
  }
  const before = await bridge.run({ kind: 'status' })
  if (signal.aborted || !completed(before) || !currentArea(scope)) {
    return
  }
  const original = await bridge.reply()
  if (signal.aborted || !original.trim() || original.length > maxReplyLength) {
    return
  }
  const after = await bridge.run({ kind: 'status' })
  if (signal.aborted || !completed(after) || before.revision !== after.revision) {
    return
  }
  return original
}

function prepare(original: string, area: Area, label: string): Review {
  const body = original.trim()
  const title = Array.from(body.slice(0, 160).split(/\r?\n/u, 1)[0]).slice(0, 80).join('')
  const start = Array.from(body.slice(0, 642))
  const excerpt = start.slice(0, 320).join('') + (start.length > 320 ? '…' : '')
  // Scope the identity to the area so a second pane cannot add the same reply twice.
  const id = bytesToHex(sha256(utf8ToBytes(JSON.stringify(['amadeus', area.id, original]))))
  return { id, original, title, body, citation: [label, excerpt].join('\n') }
}

function addDraft(area: Area, review: Review) {
  const { id, title, body, citation } = review
  const note: Note = {
    id,
    versions: [],
    draft: { title: title.trim(), body: body.trim(), citation }
  }
  updateArea(area.id, { records: { ...area.records, notes: [note, ...area.records.notes] } })
  return checkAreaWrites()
}

export default function CompanionNote(props: Props) {
  const { area, state } = props
  const profile = useAreas((s) => (s.ready ? s.profileId : undefined))
  const active = useAppStore((s) => !s.orcaProfileSwitching && s.activeOrcaProfileId === profile)
  if (!profile || !active || area.archived || state.phase !== 'connected') {
    return null
  }
  const key = JSON.stringify([
    profile,
    area.id,
    area.projectId,
    area.binding,
    area.instance,
    area.title,
    area.project
  ])
  return <DraftReview {...props} profile={profile} key={key} />
}

function DraftReview(scope: Scope) {
  const t = useTranslate()
  const id = useId()
  const { area, bridge, state } = scope
  const [review, setReview] = useState<Review>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => pending.current?.abort(), [bridge])
  const ready = completed(state)
  const duplicate = !busy && review && area.records.notes.some((n) => n.id === review.id)
  const repeated = t(
    'aibo.performer_note_duplicate',
    'This reply is already in Arcadia for this area.'
  )
  const changed = t(
    'aibo.performer_note_changed',
    'The reply or area changed. Close this draft and review the latest reply again.'
  )
  const failed = t(
    'aibo.performer_note_failed',
    'Could not read the completed reply. Check the connection and try again.'
  )
  const waiting = t('aibo.performer_note_wait', 'Wait for Amadeus to finish replying.')
  const canSave = ready && !busy && !duplicate && review?.body.trim() && review.title.trim()

  function close() {
    pending.current?.abort()
    pending.current = null
    setReview(undefined)
    setError('')
    setBusy(false)
  }

  function read() {
    if (pending.current || !ready || (review && !canSave)) {
      return
    }
    const job = new AbortController()
    pending.current = job
    setBusy(true)
    setError('')
    void latestReply(scope, job.signal)
      .then(async (original) => {
        if (job.signal.aborted) {
          return
        }
        const current = currentArea(scope)
        if (!original || !current || (review && review.original !== original)) {
          if (review) {
            setError(changed)
          } else {
            toast.error(failed)
          }
          return
        }
        if (!review) {
          const source = t('aibo.performer_note_source', 'Amadeus · Original reply excerpt')
          setReview(prepare(original, current, source))
          return
        }
        if (current.records.notes.some((note) => note.id === review.id)) {
          setError(repeated)
          return
        }
        const saved = await addDraft(current, review)
        if (job.signal.aborted) {
          return
        }
        close()
        if (!saved) {
          toast.error(
            t(
              'aibo.performer_note_unsaved',
              'The draft is in this window. Check the area save error before closing.'
            )
          )
          return
        }
        toast.success(t('aibo.performer_note_saved', 'Private draft saved in Arcadia.'), {
          action: {
            label: t('aibo.performer_note_open', 'Open draft'),
            onClick: () => {
              if (currentArea(scope)?.records.notes.some((n) => n.id === review.id)) {
                openArea(area.id, 'arcadia', review.id)
              }
            }
          }
        })
      })
      .catch(() => {
        if (!job.signal.aborted) {
          if (review) {
            setError(failed)
          } else {
            toast.error(failed)
          }
        }
      })
      .finally(() => {
        if (pending.current === job) {
          pending.current = null
          setBusy(false)
        }
      })
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={!ready || busy} onClick={read}>
        {busy && !review ? <Loader2 className="animate-spin" /> : <BookOpen />}
        {t('aibo.performer_note_review', 'Review latest reply')}
      </Button>
      {review && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) {
              close()
            }
          }}
        >
          <DialogContent size="form" scrollable busy={busy}>
            <DialogHeader>
              <DialogTitle>{t('aibo.performer_note_title', 'New Arcadia draft')}</DialogTitle>
              <DialogDescription>
                {t(
                  'aibo.performer_note_description',
                  'Save the text and excerpt privately in this area. Approval is a separate step in Arcadia.'
                )}
              </DialogDescription>
            </DialogHeader>
            <p className="break-words text-sm font-medium">
              {area.project} / {area.title}
            </p>
            <div className="grid gap-1.5 text-sm">
              <label htmlFor={`${id}-heading`}>{t('aibo.performer_note_heading', 'Title')}</label>
              <Input
                id={`${id}-heading`}
                variant="name"
                maxLength={300}
                disabled={busy || duplicate}
                value={review.title}
                onChange={(event) => setReview({ ...review, title: event.target.value })}
              />
            </div>
            <div className="grid gap-1.5 text-sm">
              <label htmlFor={`${id}-body`}>{t('aibo.performer_note_body', 'Draft text')}</label>
              <Textarea
                id={`${id}-body`}
                rows={6}
                disabled={busy || duplicate}
                value={review.body}
                onChange={(event) => setReview({ ...review, body: event.target.value })}
              />
            </div>
            <blockquote className="scrollbar-sleek max-h-24 select-text overflow-y-auto whitespace-pre-wrap break-words border-l-2 pl-3 text-xs leading-5 text-muted-foreground">
              {review.citation}
            </blockquote>
            {(duplicate || error || !ready) && (
              <DialogError>{duplicate ? repeated : error || waiting}</DialogError>
            )}
            <DialogFooter>
              <DialogCancel>{t('aibo.performer_note_cancel', 'Cancel')}</DialogCancel>
              <Button type="button" size="sm" disabled={!canSave} onClick={read}>
                {busy && <Loader2 className="animate-spin" />}
                {t('aibo.performer_note_save', 'Save private draft')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}
