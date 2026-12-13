import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Download, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import { currentWorkspaceId } from '../../area-catalog'
import { type Area, useAreas } from '../../area-store'
import { savedRoster, type Colleague } from '../../colleagues/model'
import type { SessionAgents } from '../../sessions/session-actions'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'
import { maxVrmBytes } from '../vrm-model'
import { CharacterReview } from './CharacterReview'
import { decodeCharacter, type CharacterPackage } from './format'
import { addCharacter, readCharacter, saveCharacterFile, type ExchangeContext } from './transfer'

type Props = {
  area: Area
  worktreeId: string
  agents: SessionAgents
  person?: Colleague
  onAdded: (id: string) => void
}

type Review = {
  ctx: ExchangeContext
  value: CharacterPackage
  original?: Colleague
}

async function loadReview(ctx: ExchangeContext, source: File | Colleague): Promise<Review> {
  const original = source instanceof File ? undefined : source
  if (source instanceof File && (!source.size || source.size > maxVrmBytes + 65536 + 44)) {
    throw new Error('Invalid character size')
  }
  const value =
    source instanceof File
      ? await decodeCharacter(await new Response(source.stream()).blob())
      : await readCharacter(ctx, source)
  return { ctx, original, value }
}

async function commitReview(
  review: Review,
  value: CharacterPackage,
  brain?: TuiAgent
): Promise<Colleague | undefined> {
  if (value.media && value.media.blob !== review.value.media?.blob) {
    throw new Error('Unexpected appearance')
  }
  if (review.original) {
    await saveCharacterFile(review.ctx, review.original, value)
    return undefined
  }
  if (!brain) {
    throw new Error('Missing brain')
  }
  return addCharacter(review.ctx, value, brain)
}

export function CharacterExchange({ area, worktreeId, agents, person, onAdded }: Props) {
  const t = useTranslate()
  const profileId = useAreas((s) => (s.ready && !s.error && !s.conflict ? s.profileId : undefined))
  const input = useRef<HTMLInputElement>(null)
  const detected = useRef(agents)
  const lastSuccess = useRef<string | number | undefined>(undefined)
  const waitingForFile = useRef(false)
  const mounted = useRef(false)
  const active = useRef<ExchangeContext | undefined>(undefined)
  const [review, setReview] = useState<Review>()
  const [action, setAction] = useState<'read' | 'export' | 'save'>()
  const busy = !!action
  const pending = useDeferredPending(busy)
  const [error, setError] = useState<string>()
  useLayoutEffect(() => {
    detected.current = agents
  }, [agents])
  useLayoutEffect(() => {
    mounted.current = true
    const picker = input.current
    const canceled = () => {
      if (waitingForFile.current) {
        waitingForFile.current = false
        active.current = undefined
      }
    }
    picker?.addEventListener('cancel', canceled)
    return () => {
      mounted.current = false
      if (lastSuccess.current !== undefined) {
        toast.dismiss(lastSuccess.current)
      }
      picker?.removeEventListener('cancel', canceled)
    }
  }, [])
  useLayoutEffect(() => {
    function invalidate() {
      if (!active.current) {
        return
      }
      waitingForFile.current = false
      active.current = undefined
      setAction(undefined)
      setReview(undefined)
      setError(undefined)
    }
    const detach = useAppStore.subscribe((state, before) => {
      if (!active.current) {
        return
      }
      if (
        state.orcaProfileSwitching ||
        state.activeOrcaProfileId !== profileId ||
        state.activeView !== 'terminal' ||
        !state.workspaceSessionReady ||
        currentWorkspaceId(state) !== worktreeId ||
        selectActiveTabForWorktree(state, worktreeId)?.id !==
          selectActiveTabForWorktree(before, worktreeId)?.id
      ) {
        invalidate()
      }
    })
    const detachArea = useAreas.subscribe((state) => {
      if (
        !state.ready ||
        state.error ||
        state.conflict ||
        state.profileId !== profileId ||
        !state.areas.includes(area)
      ) {
        invalidate()
      }
    })
    return () => {
      detach()
      detachArea()
      invalidate()
    }
  }, [area, profileId, worktreeId, person])

  function prepare(ctx: ExchangeContext, source: File | Colleague) {
    if (!ctx.isCurrent()) {
      return
    }
    setAction(source instanceof File ? 'read' : 'export')
    void loadReview(ctx, source)
      .then((result) => {
        if (ctx.isCurrent()) {
          setReview(result)
        }
      })
      .catch(() => {
        if (ctx.isCurrent()) {
          active.current = undefined
          setError(
            source instanceof File
              ? t(
                  'aibo.exchange_read_failure',
                  'Could not open this .aibo-character file. Export it again from the original studio.'
                )
              : t(
                  'aibo.exchange_source_failure',
                  'Check the saved appearance and try exporting again.'
                )
          )
        }
      })
      .finally(() => {
        if (ctx.isCurrent() || !active.current) {
          setAction(undefined)
        }
      })
  }

  const open = (original?: Colleague) => {
    if (!profileId || busy || active.current) {
      return
    }
    if (lastSuccess.current !== undefined) {
      toast.dismiss(lastSuccess.current)
      lastSuccess.current = undefined
    }
    const ctx: ExchangeContext = {
      area,
      worktreeId,
      profileId,
      getAgents: () => detected.current,
      isCurrent: () => active.current === ctx
    }
    active.current = ctx
    setError(undefined)
    if (original) {
      prepare(ctx, original)
    } else {
      waitingForFile.current = true
      input.current?.click()
    }
  }
  const cancel = () => {
    if (busy) {
      return
    }
    active.current = undefined
    setReview(undefined)
    setError(undefined)
  }

  return (
    <>
      <input
        type="file"
        ref={input}
        className="hidden"
        accept=".aibo-character"
        aria-label={t('aibo.exchange_file_label', 'Choose a character file')}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (!waitingForFile.current) {
            return
          }
          waitingForFile.current = false
          if (file && active.current && !file.name.toLowerCase().endsWith('.aibo-character')) {
            active.current = undefined
            setError(
              t(
                'aibo.exchange_wrong_file',
                'Choose a .aibo-character file. For images or VRM, use New character or Edit character.'
              )
            )
          } else if (file && active.current) {
            prepare(active.current, file)
          } else {
            cancel()
          }
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!profileId || busy}
        onClick={() => open()}
      >
        {pending && action === 'read' ? <LoadingSpinner /> : <Upload />}
        {t('aibo.exchange_import', 'Import colleague')}
      </Button>
      {person && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!profileId || busy}
          onClick={() => open(person)}
        >
          {pending && action === 'export' ? <LoadingSpinner /> : <Download />}
          {t('aibo.exchange_export', 'Export colleague')}
        </Button>
      )}
      {!review && error && (
        <p role="alert" className="order-last basis-full text-xs text-destructive wrap-anywhere">
          {error}
        </p>
      )}
      {review && (
        <CharacterReview
          mode={review.original ? 'export' : 'import'}
          value={review.value}
          names={savedRoster(area).map((p) => p.name)}
          brains={agents?.chats ?? []}
          busy={busy}
          error={error}
          onCancel={cancel}
          onConfirm={(value, brain) => {
            const { ctx, original } = review
            if (busy || !ctx.isCurrent() || (!original && !brain)) {
              return
            }
            setAction('save')
            setError(undefined)
            void commitReview(review, value, brain)
              .then((added) => {
                if (added) {
                  const data = useAreas.getState()
                  if (
                    mounted.current &&
                    data.profileId === profileId &&
                    data.areas.some(
                      (next) =>
                        next.id === area.id && next.people.some((entry) => entry.id === added.id)
                    ) &&
                    currentWorkspaceId(useAppStore.getState()) === worktreeId &&
                    !active.current
                  ) {
                    onAdded(added.id)
                  }
                }
                if (ctx.isCurrent()) {
                  if (original) {
                    lastSuccess.current = toast.success(
                      t('aibo.exchange_export_ready', 'Exported the character file for {{name}}.', {
                        name: value.draft.name
                      })
                    )
                  }
                  active.current = undefined
                  setReview(undefined)
                }
              })
              .catch((exception: unknown) => {
                if (exception instanceof DOMException && exception.name === 'AbortError') {
                  return
                }
                if (ctx.isCurrent()) {
                  setError(
                    original
                      ? t(
                          'aibo.exchange_export_failure',
                          'Could not export the file. Check the appearance and save location.'
                        )
                      : t(
                          'aibo.exchange_save_failure',
                          'Could not add this colleague. Check the name, brain and available storage.'
                        )
                  )
                }
              })
              .finally(() => {
                if (ctx.isCurrent() || !active.current) {
                  setAction(undefined)
                }
              })
          }}
        />
      )}
    </>
  )
}
