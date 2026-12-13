import { useMemo, useState, useSyncExternalStore } from 'react'
import { Play, RotateCw, ShieldCheck, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter
} from '@/components/ui/dialog'
import { SecuritySurface } from '@/components/ui/security-surface'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

import {
  artifactKinds,
  artifactLabels,
  type ArtifactViewProps,
  type ArtifactKind,
  scopeId
} from './artifact'
import { watchAccess, readAccess, decodeAccess, updateAccess, pauseAccess } from './artifact-access'
import { Guest } from './ArtifactGuest'
import { useTranslate } from '@/i18n/use-translate'

type ViewProps = {
  preview?: boolean
} & ArtifactViewProps
type Scoped = ViewProps & { scope: string }

function ScopedView(props: Scoped): React.JSX.Element {
  const t = useTranslate()
  const { scope, app, preview } = props
  const access = useSyncExternalStore(watchAccess, () => (preview ? '' : readAccess(scope)))
  const grants = useMemo(() => decodeAccess(access), [access])
  const [failure, setFailure] = useState('')
  const [pauseHere, setPauseHere] = useState(false)
  const stopped = pauseHere || access?.startsWith('!')
  const stop = (reason: string, local = false): void => {
    setFailure(reason)
    if (preview || local) {
      setPauseHere(true)
      return
    }
    try {
      pauseAccess(scope)
    } catch {
      setPauseHere(true)
      setFailure('현재 화면만 중지했습니다. 다른 창의 실행 상태를 확인하세요.')
    }
  }
  const [selection, setSelection] = useState<ArtifactKind[] | null>(null)
  const [error, setError] = useState('')
  const changeAccess = (next: ArtifactKind[] | null): void => {
    try {
      updateAccess(scope, next)
      setError('')
      setSelection(null)
      setFailure('')
      setPauseHere(false)
    } catch {
      setError('이 기기에 권한을 저장할 수 없습니다. 저장 공간을 확인하세요.')
    }
  }

  if (isWebClientLocation()) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {t(
          'aibo.open_this_app_in_aibo_580112',
          'Open this app in Aibo Desktop to run it in an isolated view.'
        )}
      </p>
    )
  }
  return (
    <div className="flex size-full min-h-44 min-w-0 flex-col bg-background text-foreground">
      <SecuritySurface>
        <div className="flex flex-wrap items-center gap-1 border-b bg-background px-2 py-1 text-xs text-muted-foreground">
          {preview ? (
            <span>
              {t(
                'aibo.preview_no_access_to_area_85e3ef',
                'Preview · No access to area data or storage'
              )}
            </span>
          ) : (
            <>
              <Button size="xs" variant="ghost" onClick={() => setSelection(grants ?? [])}>
                <ShieldCheck />
                {t('aibo.data_access_041341', 'Data access')}
                {grants?.length ? ` · ${grants.length}` : ''}
              </Button>
              <span className="truncate">
                {grants?.map((kind) => artifactLabels[kind]).join(' · ')}
              </span>
            </>
          )}
          {!stopped && !failure && grants && (
            <Button className="ml-auto" size="xs" variant="ghost" onClick={() => stop('')}>
              <Square />
              {t('aibo.stop_9cb606', 'Stop')}
            </Button>
          )}
        </div>
      </SecuritySurface>
      {failure || stopped || !grants ? (
        <SecuritySurface>
          <div className="scrollbar-sleek flex flex-1 flex-col items-center justify-center gap-2 overflow-auto p-4 text-center">
            <p className="max-w-lg text-sm break-words">
              {failure || (stopped ? t('aibo.app_stopped_e8cade', 'App stopped.') : app.title)}
            </p>
            {!grants ? (
              <Button size="sm" onClick={() => setSelection([])}>
                <Play />
                {t('aibo.review_permissions_2f51a1', 'Review permissions')}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  if (preview) {
                    setPauseHere(false)
                    setFailure('')
                  } else {
                    changeAccess(grants)
                  }
                }}
              >
                <RotateCw />
                {t('aibo.run_again_689760', 'Run again')}
              </Button>
            )}
          </div>
        </SecuritySurface>
      ) : (
        <Guest key={access} {...props} access={access} grants={grants} fail={stop} />
      )}
      <Dialog
        open={selection !== null}
        onOpenChange={(value) => {
          if (!value) {
            setSelection(null)
          }
        }}
      >
        <DialogContent surface="security" scrollable>
          <DialogHeader>
            <DialogTitle>
              ‘{app.title}
              {t('aibo.data_access_775f8b', '’ · Data access')}
            </DialogTitle>
            <DialogDescription>
              {t(
                'aibo.this_version_can_read_the_c014fc',
                'This version can read the titles of items in the categories you select and open items you click. This includes future additions to this area. You can also run the app without selecting anything.'
              )}
            </DialogDescription>
          </DialogHeader>
          {selection &&
            artifactKinds.map((kind) => (
              <label key={kind} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                <Checkbox
                  checked={selection.includes(kind)}
                  onCheckedChange={(next) =>
                    setSelection(
                      next === true ? [...selection, kind] : selection.filter((k) => kind !== k)
                    )
                  }
                />
                {artifactLabels[kind]}{' '}
                <span className="ml-auto text-xs text-muted-foreground">
                  {props.context[kind].length}개
                </span>
              </label>
            ))}
          <p className="text-xs text-muted-foreground">
            {t(
              'aibo.saving_reopens_the_app_reducing_93571a',
              'Saving reopens the app. Reducing or revoking permissions also clears this version’s saved data. Your source materials stay intact.'
            )}
          </p>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            {grants && (
              <Button variant="ghost-destructive" onClick={() => changeAccess(null)}>
                {t('aibo.revoke_permission_to_run_a73e40', 'Revoke permission to run')}
              </Button>
            )}
            <Button variant="ghost" onClick={() => setSelection(null)}>
              {t('aibo.cancel_19b2d1', 'Cancel')}
            </Button>
            <Button onClick={() => changeAccess(selection)}>
              {t('aibo.allow_and_run_af2513', 'Allow and run')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export function ArtifactView(props: ViewProps): React.JSX.Element {
  const scope = useMemo(() => scopeId(props.areaId, props.app), [props.areaId, props.app])
  return <ScopedView key={scope} {...props} scope={scope} />
}
