import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useDeferredPending } from '@/components/native-chat/mcp/use-deferred-pending'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { SecuritySurface } from '@/components/ui/security-surface'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { sessionFreeListing } from './brain-catalog-context'
import { readBrainModels } from './brain-catalog'
import { chatModelSchema, type Colleague } from './model'

type Models = ReadonlyMap<string, string>
type Result = Models | 'loading' | 'refreshing' | 'failed'

function choices(rows: Awaited<ReturnType<typeof readBrainModels>>): Models {
  const models = new Map<string, string>()
  for (const { id, label } of rows) {
    if (!models.has(id) && chatModelSchema.safeParse(id).success) {
      models.set(id, chatModelSchema.safeParse(label).success ? label : id)
    }
  }
  return models
}

export function useBrainModels(
  { id, agent }: Colleague,
  worktreeId?: string,
  host?: ExecutionHostId
) {
  const owner = useMemo(() => ({ id, agent, worktreeId, host }), [id, agent, worktreeId, host])
  const [read, setRead] = useState<{ owner: typeof owner; result: Result }>()
  const active = useRef<AbortController | null>(null)
  const result = read?.owner === owner ? read.result : undefined

  useLayoutEffect(() => {
    return () => {
      if (active.current) {
        active.current.abort()
        active.current = null
        // A hidden Aibo tab retains state after React disconnects the effects.
        setRead(undefined)
      }
    }
  }, [owner])

  async function load() {
    if (!host || !worktreeId || active.current) {
      return
    }
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    setRead({ owner, result: result ? 'refreshing' : 'loading' })
    return readBrainModels({ agent, worktreeId, host, signal, refresh: !!result })
      .then((rows) => {
        if (!signal.aborted) {
          setRead({ owner, result: choices(rows) })
        }
      })
      .catch(() => {
        if (!signal.aborted) {
          setRead({ owner, result: 'failed' })
        }
      })
      .finally(() => {
        if (active.current === controller) {
          active.current = null
        }
      })
  }

  return {
    scope: JSON.stringify(owner),
    models: typeof result === 'object' ? result : undefined,
    loading: result === 'loading' || result === 'refreshing',
    refresh: !!result && result !== 'loading',
    failed: result === 'failed',
    supportsModel: sessionFreeListing(agent),
    load: host && worktreeId && sessionFreeListing(agent) ? load : undefined
  }
}

type Props = {
  catalog: ReturnType<typeof useBrainModels>
  value?: string
  unchecked: boolean
  disabled?: boolean
  onChange: (model?: string) => void
}

const prefix = 'model:'

export function BrainModelPicker({ catalog, value, unchecked, disabled, onChange }: Props) {
  const t = useTranslate()
  const id = useId()
  const { load, models, loading, failed } = catalog
  const delayed = useDeferredPending(loading)
  const spinning = loading && delayed
  const fallback = t('aibo.people_model_default', 'Agent default')
  const label = value ?? fallback
  const displayName = value && models?.get(value)
  const missing = value !== undefined && !models?.has(value)
  const locked = disabled || loading || (value === undefined && !models?.size)

  function select(next: string) {
    if (locked) {
      return
    }
    if (next === 'default' && value !== undefined) {
      onChange(undefined)
    } else if (next.startsWith(prefix)) {
      const model = next.slice(prefix.length)
      if (models?.has(model) && model !== value) {
        onChange(model)
      }
    }
  }

  function status() {
    if (!load && !disabled) {
      return t('aibo.people_model_unavailable', 'Cannot check models for this agent here.')
    }
    if (failed) {
      return t('aibo.people_model_failed', 'Could not load models. Try again.')
    }
    if (models?.size === 0) {
      return t('aibo.people_model_empty', 'No models to choose from here.')
    }
    if (models && missing) {
      return t('aibo.people_model_missing', 'The selected model is missing from this list.')
    }
    return undefined
  }
  if (!catalog.supportsModel && value === undefined) {
    return null
  }
  const message = status()

  return (
    <SecuritySurface>
      <div className="min-w-0 space-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Label htmlFor={id} className="basis-full @sm/colleague:basis-auto">
            {t('aibo.people_model', 'New chat model')}
          </Label>
          <Select
            value={value === undefined ? 'default' : `${prefix}${value}`}
            disabled={locked}
            onValueChange={select}
          >
            <SelectTrigger
              id={id}
              size="sm"
              density="compact"
              className="min-w-0 flex-1 basis-36"
              aria-invalid={unchecked && !loading}
              aria-describedby={`${id}-hint ${id}-status`}
            >
              <SelectValue>
                <bdi className="truncate">{label}</bdi>
              </SelectValue>
            </SelectTrigger>
            <SecuritySurface>
              <SelectContent
                position="popper"
                align="start"
                className="w-(--radix-select-trigger-width)"
              >
                <SelectItem value="default">{fallback}</SelectItem>
                {missing && (
                  <SelectItem value={`${prefix}${value}`} disabled className="wrap-anywhere">
                    <bdi>{value}</bdi>
                  </SelectItem>
                )}
                {models &&
                  Array.from(models, ([model, name], index) => (
                    <SelectItem
                      key={model}
                      value={`${prefix}${model}`}
                      className="wrap-anywhere"
                      textValue={name}
                      aria-describedby={model !== name ? `${id}-option-${index}` : undefined}
                      description={
                        model !== name && (
                          <bdi id={`${id}-option-${index}`} className="font-mono">
                            {model}
                          </bdi>
                        )
                      }
                    >
                      <bdi>{name}</bdi>
                    </SelectItem>
                  ))}
              </SelectContent>
            </SecuritySurface>
          </Select>
          <Button
            type="button"
            variant="ghost-inset"
            size="toolbar"
            disabled={disabled || !load}
            aria-disabled={loading || undefined}
            aria-busy={loading}
            aria-controls={id}
            aria-describedby={`${id}-status`}
            onClick={loading ? undefined : () => void load?.()}
          >
            {spinning ? (
              <LoadingSpinner className="size-3.5" />
            ) : (
              <RefreshCw className="size-3.5" />
            )}
            {catalog.refresh
              ? t('aibo.people_model_refresh', 'Refresh models')
              : t('aibo.people_model_load', 'Load models')}
          </Button>
        </div>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {displayName && displayName !== value && (
            <bdi className="block wrap-anywhere text-foreground">{displayName}</bdi>
          )}
          {t(
            'aibo.people_model_hint',
            'This preference applies only to new chats with this colleague. Existing chats stay unchanged.'
          )}
        </p>
        <div
          id={`${id}-status`}
          role="status"
          className="space-y-1 text-xs text-muted-foreground empty:sr-only"
        >
          {spinning && (
            <span className="sr-only">{t('aibo.people_model_loading', 'Loading models…')}</span>
          )}
          {models && !message && (
            <span className="sr-only">{t('aibo.people_model_ready', 'Model list loaded.')}</span>
          )}
          {message && <p className={failed ? 'text-destructive' : undefined}>{message}</p>}
          {unchecked && !loading && (
            <p className="text-destructive">
              {t(
                'aibo.people_model_unchecked',
                'Before saving, check this model again or choose the agent default.'
              )}
            </p>
          )}
        </div>
      </div>
    </SecuritySurface>
  )
}
