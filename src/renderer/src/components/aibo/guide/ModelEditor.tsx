import { useLayoutEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { sameStructuredAgentSessionOwnerInputs } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import { checkAreaWrites, updateArea, useAreas } from '../area-store'
import type { WorkspaceLink } from '../area-catalog'
import { ColleagueEditor, sameProfile, type Edit } from '../colleagues/ColleagueEditor'
import type { Colleague } from '../colleagues/model'
import { samePerson, savePeople } from '../sessions/delegation'
import { guideMember, guideWorkspaceMatches } from '../sessions/guide-routing'
import { useSessionAgents } from '../sessions/session-actions'
import { teamWorkspace } from '../sessions/team-routing'
import { destinationKey, destinationLabel, type Destination } from './GuidePeople'
import { finishModelReview, useGuide, type Draft, type ModelReview } from './entry'
import { folderContext } from './folder-request'

export type Recovery = {
  profile: string
  target: Destination
  workspace: WorkspaceLink
  draft: Draft
  hadRecords: boolean
}

function currentArea(editing: Recovery) {
  const { profile, draft } = editing
  const guide = useGuide.getState()
  if (
    guide.profileId !== profile ||
    guide.active !== draft.id ||
    guide.pending ||
    guide.drafts.find((item) => item.id === draft.id) !== draft
  ) {
    return
  }
  return matchingArea(editing)
}

function matchingArea({
  profile,
  target,
  workspace
}: Pick<Recovery, 'profile' | 'target' | 'workspace'>) {
  const app = useAppStore.getState()
  const data = useAreas.getState()
  const matches = data.areas.filter((area) => area.id === target.area.id)
  const area = matches[0]
  if (
    !area ||
    area.archived ||
    matches.length !== 1 ||
    !data.ready ||
    data.error ||
    data.conflict ||
    data.profileId !== profile ||
    app.activeOrcaProfileId !== profile ||
    app.orcaProfileSwitching ||
    !app.workspaceSessionReady ||
    (app.activeWorktreeId === workspace.id &&
      app.activeWorkspaceExecutionHostId != null &&
      app.activeWorkspaceExecutionHostId !== workspace.host) ||
    area.projectId !== target.area.projectId ||
    destinationKey(area, target.person) !== target.key ||
    !guideMember(area, target.person) ||
    !sameProfile(
      area.people.find((p) => p.id === target.person.id),
      target.person
    ) ||
    !guideWorkspaceMatches(teamWorkspace(app, area), workspace)
  ) {
    return
  }
  return area
}

// The area store updates optimistically. Confirm the write and its destination together.
async function confirmSave(editing: Recovery, review: ModelReview) {
  const written = await checkAreaWrites().catch(() => false)
  const saved = written && !useAreas.getState().pending && !!matchingArea(editing)
  finishModelReview(editing.profile, editing.draft.id, editing.target.key, review, saved)
}

type Props = {
  editing: Recovery
  currentKey?: string
  onCancel: () => void
  onReview: (key: string, changedModel: boolean) => void
}

export function ModelEditor({ editing, currentKey, onCancel, onReview }: Props) {
  const t = useTranslate()
  const { target, profile, draft, workspace } = editing
  const original = target.person
  const [edit, setEdit] = useState<Edit>({ original, draft: original })
  const [stale, setStale] = useState(false)
  const people = useAreas((s) => s.areas.find((a) => a.id === target.area.id)?.people)
  const changed = currentKey !== target.key || stale
  const agents = useSessionAgents(workspace.id, !changed)
  const available = agents?.host === workspace.host

  // A switch away and back can happen before React commits the next render.
  useLayoutEffect(() => {
    const check = () => {
      if (!currentArea(editing)) {
        setStale(true)
      }
    }
    const stopApp = useAppStore.subscribe((next, previous) => {
      if (
        next.activeOrcaProfileId !== previous.activeOrcaProfileId ||
        next.orcaProfileSwitching !== previous.orcaProfileSwitching ||
        next.workspaceSessionReady !== previous.workspaceSessionReady ||
        !sameStructuredAgentSessionOwnerInputs(next, previous)
      ) {
        check()
      }
    })
    const stopAreas = useAreas.subscribe(check)
    const stopGuide = useGuide.subscribe(check)
    check()
    return () => {
      stopApp()
      stopAreas()
      stopGuide()
    }
  }, [editing])

  function save(person: Colleague) {
    const area = currentArea(editing)
    if (
      changed ||
      !area ||
      area.people !== people ||
      person.id !== original.id ||
      agents?.host !== workspace.host ||
      !agents.chats.includes(person.agent)
    ) {
      setStale(true)
      return
    }
    // Keep validated paths when only the model changes. The new form starts unchecked.
    const folder =
      draft.folder &&
      samePerson({ ...person, chatModel: original.chatModel }, original) &&
      folderContext(draft.folder, { profileId: profile, area, person: original, workspace })
        ? { ...draft.folder, person }
        : undefined
    const key = destinationKey(area, person)
    const updated = area.people.map((p) => (p.id === person.id ? person : p))
    const afterEdit: ModelReview = {
      status: 'saving',
      previous: { agent: original.agent, chatModel: original.chatModel },
      hadRecords: editing.hadRecords,
      removedPaths: !!draft.folder && !folder
    }
    updateArea(area.id, savePeople(area, updated))
    useGuide.setState((state) => ({
      drafts: state.drafts.map((item): Draft =>
        item === draft ? { ...draft, recipientKey: key, folder, afterEdit } : item
      )
    }))
    void confirmSave({ ...editing, target: { ...target, key, person } }, afterEdit)
    onReview(key, person.agent !== original.agent || person.chatModel !== original.chatModel)
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent size="review" surface="security" className="h-auto" showCloseButton scrollable>
        <DialogHeader>
          <DialogTitle>{t('aibo.people_edit_title', 'Edit colleague')}</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {destinationLabel(target.area, workspace.title)} · {original.name}
          </DialogDescription>
        </DialogHeader>
        {changed || !people || (agents && !available) ? (
          <>
            <DialogError>
              {t(
                'aibo.team_route_changed',
                'The recipient or workspace changed. Review the request again.'
              )}
            </DialogError>
            <Button type="button" variant="outline" onClick={onCancel}>
              {t('aibo.people_cancel', 'Cancel')}
            </Button>
          </>
        ) : (
          <>
            {original.chatModel && (
              <p role="status" className="text-xs font-medium wrap-anywhere">
                {t('aibo.guide_recover_model', 'Could not verify the previous model · {{model}}', {
                  model: original.chatModel
                })}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {t(
                'aibo.guide_edit_hint',
                'Use Load models to find a replacement, or choose the agent default. Saving does not send your request.'
              )}
              {draft.folder && ' '}
              {draft.folder &&
                t(
                  'aibo.guide_edit_paths_hint',
                  'Changing the name, role or agent removes copied file paths from the request.'
                )}
            </p>
            {!agents && (
              <p role="status" className="text-xs text-muted-foreground">
                {t('aibo.checking_agents_cd0530', 'Checking agents…')}
              </p>
            )}
            <ColleagueEditor
              worktreeId={workspace.id}
              edit={edit}
              people={people}
              reserved={target.area.missingBrains}
              agents={agents}
              disableSave={!available}
              onEdit={setEdit}
              onSave={save}
              onCancel={onCancel}
            >
              <p role="status" className="text-xs font-medium wrap-anywhere">
                {t('aibo.guide_edit_pending', 'New chat model to save · {{model}}', {
                  model: edit.draft.chatModel ?? t('aibo.people_model_default', 'Agent default')
                })}
              </p>
            </ColleagueEditor>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
