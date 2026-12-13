import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { requireBrainModel } from '../colleagues/require-brain-model'
import type { Proposal } from './GuideTarget'

type Props = {
  agent: Proposal['person']['agent']
  workspace: Proposal['workspace']
  message: string
  model: string
  disabled: boolean
  onReady: () => void
}

export function ModelRetry({ agent, workspace, message, model, disabled, onReady }: Props) {
  const t = useTranslate()
  const [state, setState] = useState<'initial' | 'pending' | 'failed'>('initial')
  const checking = state === 'pending'
  function check() {
    setState('pending')
    // Listing models never submits the draft. A later submit checks again before creating the chat.
    void requireBrainModel({ worktreeId: workspace.id, host: workspace.host, agent }, model).then(
      onReady,
      () => setState('failed')
    )
  }
  return (
    <div className="space-y-2">
      <DialogError>{message}</DialogError>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={disabled || checking}
        aria-busy={checking}
        onClick={check}
      >
        <RefreshCw />
        {t('aibo.brain_retry', 'Check model again')}
      </Button>
      <p role="status" className="text-xs text-muted-foreground empty:sr-only">
        {checking && t('aibo.people_model_loading', 'Loading models…')}
        {state === 'failed' &&
          t('aibo.brain_retry_failed', 'Still unavailable. Your draft is unchanged.')}
      </p>
    </div>
  )
}
