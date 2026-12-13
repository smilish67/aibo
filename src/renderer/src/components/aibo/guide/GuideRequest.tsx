import { useState } from 'react'
import { ArrowUpRight, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { maxDraftLength } from '../../../../../shared/aibo/companion'
import { useAreas } from '../area-store'
import { openArea, setAreaDialog } from '../area-navigation'
import { type Receipt, Sent } from './GuideReceipt'
import { sendGuideRequest } from '../sessions/guide-delivery'
import { DeliveryUncertain } from '../sessions/session-actions'
import { ModelUnavailable, SessionProblem } from '../sessions/session-html'
import { ModelEditor, type Recovery } from './ModelEditor'
import { GuideHistory } from './GuideHistory'
import { GuidePeople, rankedPeople } from './GuidePeople'
import { GuideTarget, type Proposal } from './GuideTarget'
import { closeGuide, useGuide, reviseRequest } from './entry'

export default function GuideRequest({ profile, id }: { profile: string; id: string }) {
  const t = useTranslate()
  const areas = useAreas((s) => s.areas)
  const { drafts, pending } = useGuide()
  const draft = drafts.find((item) => item.id === id)
  const text = draft?.text ?? ''
  const people = rankedPeople(text, areas)
  const [selected, select] = useState<string | undefined>(draft?.recipientKey)
  const [result, setResult] = useState<Receipt>()
  const [editing, setEditing] = useState<Recovery>()
  const [modelFailure, setModelFailure] = useState<{
    key: string
    message: string
    workspace: Proposal['workspace']
  }>()
  const [failure, setFailure] = useState<{ message: string; uncertain: boolean }>()
  const person =
    selected === undefined
      ? people.find((p) => p.match.explicit)
      : people.find((p) => p.key === selected)
  const stale = !!selected && !person
  const label = t('aibo.guide_task', 'What would you like to delegate?')
  const activeAreas = areas.filter((a) => !a.archived)
  const blocked = pending || !!failure?.uncertain || !!editing
  async function send(proposal: Proposal) {
    const current = useGuide.getState()
    const latest = current.drafts.find((d) => d.id === id)
    if (
      current.profileId !== profile ||
      current.active !== id ||
      current.pending ||
      blocked ||
      result ||
      !latest ||
      latest.afterEdit !== draft?.afterEdit ||
      (latest.afterEdit && latest.afterEdit.status !== 'saved') ||
      latest.folder !== proposal.folder ||
      latest.text !== proposal.text
    ) {
      return
    }
    useGuide.setState({ pending: true })
    setFailure(undefined)
    try {
      const row = await sendGuideRequest(proposal)
      setResult({ row, areaId: proposal.area.id, resumed: !!proposal.resumeToken })
      useGuide.setState((s) => ({ drafts: s.drafts.filter((d) => d.id !== id) }))
    } catch (e) {
      if (e instanceof ModelUnavailable && person) {
        setModelFailure({ key: person.key, workspace: proposal.workspace, message: e.message })
      } else {
        setFailure({
          uncertain: e instanceof DeliveryUncertain || !(e instanceof SessionProblem),
          message:
            e instanceof SessionProblem
              ? e.message
              : t(
                  'aibo.team_route_uncertain',
                  'Check the original chat before retrying. Delivery could not be confirmed.'
                )
        })
      }
    }
    if (useGuide.getState().active === id) {
      useGuide.setState({ pending: false })
    }
  }
  function change(key: string) {
    select(key)
    useGuide.setState((s) => ({
      drafts: s.drafts.map((d) =>
        d.id === id ? { ...d, recipientKey: key, folder: undefined, afterEdit: undefined } : d
      )
    }))
    setFailure(undefined)
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !editing) {
          closeGuide(!!result || !!failure?.uncertain)
        }
      }}
    >
      <DialogContent
        size="review"
        surface="security"
        className="h-auto"
        busy={pending || !!editing}
        showCloseButton
        scrollable
      >
        {result ? (
          <Sent profile={profile} result={result} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t('aibo.guide_open', 'Ask Aibo')}</DialogTitle>
              <DialogDescription>
                {draft?.folder
                  ? t(
                      'aibo.copies_intro',
                      'Describe what to do with these copies. Changing colleagues removes their paths.'
                    )
                  : draft?.fromCompanion
                    ? t(
                        'aibo.guide_from',
                        'From Amadeus. Check the transcript, workspace and recipient before sending.'
                      )
                    : t(
                        'aibo.guide_intro',
                        'Name a colleague, or describe the work to find someone across your areas.'
                      )}
              </DialogDescription>
            </DialogHeader>
            <Textarea
              aria-label={label}
              placeholder={t(
                'aibo.guide_example',
                'Ask Haru to check the subtitles for this episode.'
              )}
              maxLength={maxDraftLength}
              rows={3}
              disabled={blocked}
              className="min-h-20 max-h-48"
              value={text}
              onChange={(e) => {
                reviseRequest(id, e.target.value)
                if (!e.target.value.trim() && !draft?.recipientKey) {
                  select(undefined)
                }
                setFailure(undefined)
              }}
              onKeyDown={(e) => {
                if (
                  (e.metaKey || e.ctrlKey) &&
                  e.key === 'Enter' &&
                  !e.nativeEvent.isComposing &&
                  !draft?.fromCompanion &&
                  !draft?.folder &&
                  person
                ) {
                  e.preventDefault()
                  const form = e.currentTarget
                    .closest('[role="dialog"]')
                    ?.querySelector<HTMLFormElement>('form[data-aibo-guide-send]')
                  form?.requestSubmit()
                }
              }}
            />
            {stale && (
              <DialogError>
                {t(
                  'aibo.team_route_changed',
                  'The recipient or workspace changed. Review the request again.'
                )}
              </DialogError>
            )}
            {failure && <DialogError>{failure.message}</DialogError>}
            {person ? (
              <GuideTarget
                key={person.key}
                profile={profile}
                target={person}
                folder={draft?.folder}
                afterEdit={draft?.afterEdit}
                text={text}
                change={() => change('')}
                busy={pending}
                blocked={blocked}
                modelFailure={modelFailure?.key === person.key ? modelFailure.message : undefined}
                onEdit={(hadRecords) => {
                  if (draft && modelFailure?.key === person.key && !blocked) {
                    setEditing({
                      profile,
                      target: person,
                      workspace: modelFailure.workspace,
                      hadRecords,
                      draft
                    })
                  }
                }}
                onModelReady={() =>
                  setModelFailure((prior) => (prior === modelFailure ? undefined : prior))
                }
                send={(proposal) => void send(proposal)}
              />
            ) : people.length ? (
              <GuidePeople people={people} choose={change} />
            ) : (
              <section className="space-y-1">
                <p className="text-sm">
                  {t('aibo.guide_empty', 'Add a colleague in Sessions to get started.')}
                </p>
                {activeAreas.map((a) => (
                  <Button
                    key={a.id}
                    type="button"
                    size="sm"
                    variant="ghost-inset"
                    onClick={() => {
                      closeGuide()
                      openArea(a.id, 'sessions')
                    }}
                  >
                    {a.project} / {a.title}
                    <ArrowUpRight />
                  </Button>
                ))}
                {!activeAreas.length && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      closeGuide()
                      setAreaDialog({ kind: 'list' })
                    }}
                  >
                    {t('aibo.all_areas_fadba9', 'All areas')}
                  </Button>
                )}
              </section>
            )}
            {!person && <GuideHistory areas={areas} profile={profile} query={text} />}
            {(text || drafts.length > 1) && !pending && (
              <div className="flex gap-2 border-t pt-2 justify-between">
                <Button
                  size="sm"
                  type="button"
                  variant="ghost-muted"
                  onClick={() => closeGuide(true)}
                >
                  {t('aibo.guide_discard', 'Discard draft')}
                </Button>
                {drafts.length > 1 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      useGuide.setState({
                        active:
                          drafts[(drafts.findIndex((item) => item.id === id) + 1) % drafts.length]
                            .id
                      })
                    }
                  >
                    {t('aibo.guide_next', 'Next draft · {{count}}', { count: drafts.length })}
                    <ChevronRight />
                  </Button>
                )}
              </div>
            )}
          </>
        )}
        {editing && (
          <ModelEditor
            editing={editing}
            currentKey={person?.key}
            onCancel={() => setEditing(undefined)}
            onReview={(key, changedModel) => {
              select(key)
              setModelFailure((prior) => (prior && !changedModel ? { ...prior, key } : undefined))
              setEditing(undefined)
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
