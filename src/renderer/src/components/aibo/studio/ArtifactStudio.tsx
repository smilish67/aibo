import { useState } from 'react'
import { ArrowLeft, ArrowUpRight, CodeXml, Copy, Download, House, Save, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ArtifactSourceEditor } from './ArtifactSourceEditor'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { ArtifactView } from './ArtifactView'
import { saveVersion, validSource, MAX_VERSIONS, type ArtifactStudioProps } from './artifact'
import { retireVersions } from './artifact-access'
import { downloadTemplate } from './templates'
import { AppLibrary, generatedApp, type Draft } from './AppLibrary'
import { useTranslate } from '@/i18n/use-translate'

const buffers = new Map<string, Draft>()

export function ArtifactStudio(props: ArtifactStudioProps): React.JSX.Element {
  const t = useTranslate()
  const { areaId, apps, context, initialHTML, onNavigate, onChange, onRequest, onOpen, onHome } =
    props
  const [draft, setDraft] = useState<Draft | null>(
    () => buffers.get(areaId) ?? (initialHTML ? generatedApp(initialHTML) : null)
  )
  const [lastIncoming, setLastIncoming] = useState(() =>
    buffers.has(areaId) ? undefined : initialHTML
  )
  const [dialog, setDialog] = useState<'remove' | 'discard' | 'export' | 'replace' | null>(null)
  const [error, setError] = useState('')
  const current = apps.find((item) => item.id === draft?.id)
  const pending = Boolean(initialHTML && initialHTML !== lastIncoming)
  const conflict = draft?.id !== undefined && (!current || draft.base !== current.versions[0].id)
  const valid = Boolean(draft?.title.trim() && validSource(draft.html))
  const dirty = Boolean(
    draft && (!current || current.title !== draft.title || current.versions[0].html !== draft.html)
  )
  const change = (next: Draft | null): void => {
    if (next) {
      buffers.set(areaId, { ...next, preview: undefined })
    } else {
      buffers.delete(areaId)
    }
    setDraft(next)
    setError('')
    setDialog(null)
  }
  const loadIncoming = (): void => {
    if (initialHTML) {
      setLastIncoming(initialHTML)
      change(generatedApp(initialHTML))
    }
  }
  const save = (target: 'open' | 'home' | 'list' | 'copy'): void => {
    if (!draft || !valid || (conflict && target !== 'copy')) {
      return
    }
    const next = saveVersion(target === 'copy' ? undefined : current, draft.title, draft.html)
    const list =
      target === 'copy' || !current
        ? [next, ...apps]
        : apps.map((item) => (item.id === next.id ? next : item))
    try {
      if (current) {
        retireVersions(areaId, current, next)
      }
    } catch {
      toast.error(
        t('aibo.couldnt_stop_the_previous_version_1fafb8', 'Couldn’t stop the previous version.')
      )
      return
    }
    onChange(list)
    change(null)
    if (target === 'home') {
      onHome(next.id)
    }
    if (target === 'open') {
      onOpen(next.id)
    }
  }
  const remove = (): void => {
    if (!current) {
      return
    }
    try {
      retireVersions(areaId, current)
      onChange(apps.filter((item) => item.id !== current.id))
      change(null)
    } catch {
      setError(
        t('aibo.nav_couldnt_clear_stored_data_the', 'Couldn’t clear stored data. The app was kept.')
      )
    }
  }
  const offer = pending ? (
    <div className="flex flex-wrap items-center justify-between gap-1 border-b bg-muted px-4 py-2 text-sm">
      {t('aibo.your_agents_code_is_ready_d13eec', 'Your agent’s code is ready to review.')}
      <Button
        size="toolbar"
        variant="outline"
        onClick={() => (dirty ? setDialog('replace') : loadIncoming())}
      >
        {t('aibo.review_code_7b5f5a', 'Review code')}
      </Button>
    </div>
  ) : null

  if (!draft) {
    return (
      <AppLibrary
        onRequest={onRequest}
        onOpen={onOpen}
        onHome={onHome}
        apps={apps}
        offer={offer}
        change={change}
      />
    )
  }
  const preview = draft.preview
  const previewChanged = preview && preview.versions[0].html !== draft.html
  return (
    <div className="@container/studio flex min-h-0 flex-1 flex-col">
      {offer}
      <div className="flex flex-wrap items-center gap-2 border-b p-2">
        <Button
          variant="ghost"
          size="toolbar"
          onClick={() => (dirty ? setDialog('discard') : change(null))}
        >
          <ArrowLeft />
          {t('aibo.studio_196711', 'App Studio')}
        </Button>
        <Input
          density="compact"
          className="min-w-24 flex-1"
          aria-label={t('aibo.app_name_6848db', 'App name')}
          maxLength={100}
          value={draft.title}
          placeholder={t('aibo.app_name_6848db', 'App name')}
          onChange={(event) => change({ ...draft, title: event.target.value })}
        />
        <Button
          variant="outline"
          size="toolbar"
          disabled={!valid}
          onClick={() => setDialog('export')}
        >
          <Download />
          {t('aibo.export_as_template_1fbc40', 'Export as template')}
        </Button>
      </div>
      <div className="scrollbar-sleek grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(240px,1fr)] overflow-auto @3xl/studio:grid-cols-[minmax(280px,2fr)_minmax(320px,3fr)] @3xl/studio:grid-rows-1">
        <ArtifactSourceEditor draft={draft} current={current} change={change} />
        <div className="flex min-h-72 min-w-0 flex-col @3xl/studio:min-h-0">
          {previewChanged && (
            <p className="border-b px-3 py-2 text-xs text-muted-foreground">
              {t('aibo.run_again_to_apply_your_457bb2', 'Run again to apply your changes.')}
            </p>
          )}
          {preview ? (
            <ArtifactView
              app={preview}
              areaId={areaId}
              context={context}
              onNavigate={onNavigate}
              preview
            />
          ) : (
            <div className="m-auto max-w-sm p-5 text-center">
              <CodeXml className="mx-auto mb-3 size-7 text-muted-foreground" />
              <h2 className="text-sm font-semibold">{t('aibo.preview_417a33', 'Preview')}</h2>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                {t(
                  'aibo.include_styles_and_scripts_in_14f6a0',
                  'Include styles and scripts in the HTML. External connections are blocked. After saving, choose what the app can read under Data access.'
                )}
              </p>
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t p-2">
        {current && (
          <Button size="toolbar" variant="ghost-destructive" onClick={() => setDialog('remove')}>
            <Trash2 />
            {t('aibo.delete_fc81e2', 'Delete')}
          </Button>
        )}
        {current && (
          <Button size="toolbar" variant="ghost" disabled={!valid} onClick={() => save('copy')}>
            <Copy />
            {t('aibo.save_a_copy_1c9075', 'Save a copy')}
          </Button>
        )}
        <span
          className={cn(
            'min-w-0 flex-1 text-xs text-muted-foreground',
            (!valid || conflict) && 'text-destructive'
          )}
        >
          {conflict
            ? t(
                'aibo.the_original_has_changed_save_a57da2',
                'The original has changed. Save a copy instead.'
              )
            : !valid
              ? t(
                  'aibo.enter_an_app_name_and_1297d8',
                  'Enter an app name and up to 512 KiB of code.'
                )
              : current && draft.selected && draft.selected !== current.versions[0].id
                ? t(
                    'aibo.saving_restores_the_selected_code_dc0ad6',
                    'Saving restores the selected code as a new version.'
                  )
                : current
                  ? t(
                      'aibo.the_latest_versions_are_kept_7fe93f',
                      'The latest {{value0}} versions are kept.',
                      { value0: MAX_VERSIONS }
                    )
                  : ''}
        </span>
        <Button
          variant="ghost"
          size="toolbar"
          disabled={!valid || conflict}
          onClick={() => save('list')}
        >
          <Save />
          {t('aibo.save_1f1712', 'Save')}
        </Button>
        <Button
          variant="outline"
          size="toolbar"
          disabled={!valid || conflict}
          onClick={() => save('home')}
        >
          <House />
          {dirty
            ? t('aibo.save_and_set_as_home_230569', 'Save and set as home')
            : t('aibo.set_as_home_4d270f', 'Set as home')}
        </Button>
        <Button size="toolbar" disabled={!valid || conflict} onClick={() => save('open')}>
          {dirty ? t('aibo.save_and_open_dcb6d8', 'Save and open') : t('aibo.open_e56371', 'Open')}
          <ArrowUpRight />
        </Button>
      </div>
      <Dialog
        open={dialog !== null}
        onOpenChange={(next) => {
          if (!next) {
            setDialog(null)
          }
        }}
      >
        <DialogContent surface="security">
          <DialogHeader>
            <DialogTitle>
              {dialog === 'remove'
                ? t('aibo.delete_this_app_eb1d57', 'Delete this app?')
                : dialog === 'export'
                  ? t('aibo.export_app_template_e38865', 'Export app template?')
                  : dialog === 'replace'
                    ? t('aibo.replace_with_new_code_5b0d6b', 'Replace with new code?')
                    : t('aibo.finish_editing_25047e', 'Finish editing?')}
            </DialogTitle>
            <DialogDescription>
              {dialog === 'remove'
                ? t(
                    'aibo.this_removes_the_app_its_0c8a75',
                    'This removes the app, its version history and its saved data from this area. Your source materials stay intact.'
                  )
                : dialog === 'export'
                  ? t(
                      'aibo.only_the_name_and_code_a3dda1',
                      'Only the name and code go into the JSON file. Remove any secrets or personal information from the code before exporting.'
                    )
                  : t('aibo.youll_lose_unsaved_edits_95e6b2', 'You’ll lose unsaved edits.')}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialog(null)}>
              {t('aibo.cancel_19b2d1', 'Cancel')}
            </Button>
            <Button
              variant={dialog === 'export' ? 'default' : 'destructive'}
              onClick={() => {
                if (dialog === 'remove') {
                  remove()
                }
                if (dialog === 'discard') {
                  change(null)
                }
                if (dialog === 'replace') {
                  loadIncoming()
                }
                if (dialog === 'export') {
                  downloadTemplate(draft)
                  setDialog(null)
                }
              }}
            >
              {dialog === 'remove'
                ? t('aibo.delete_app_2b1c20', 'Delete app')
                : dialog === 'export'
                  ? t('aibo.export_c3a6ac', 'Export')
                  : dialog === 'replace'
                    ? t('aibo.replace_053d5d', 'Replace')
                    : t('aibo.leave_without_saving_6c8255', 'Leave without saving')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
