import { useState } from 'react'
import { ArrowUp, Sparkles } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { IconAction } from './HomeControls'

export function AppRequest({
  onRequest
}: {
  onRequest: (prompt: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [prompt, setPrompt] = useState('')
  return (
    <form
      className="flex items-center gap-3 rounded-xl border bg-card text-card-foreground pl-4 pr-2 py-2 shadow-xs focus-within:border-ring"
      onSubmit={(event) => {
        event.preventDefault()
        if (prompt.trim()) {
          onRequest(prompt.trim())
          setPrompt('')
        }
      }}
    >
      <Sparkles className="size-4 shrink-0 text-muted-foreground" />
      <Input
        surface="embedded"
        aria-label={t('aibo.ask_aibo_to_build_an_b95691', 'Ask Aibo to build an app')}
        placeholder={t(
          'aibo.describe_the_app_you_want_2ee2b8',
          'Describe the app you want Aibo to build'
        )}
        className="flex-1"
        autoComplete="off"
        value={prompt}
        onChange={(event) => setPrompt(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && prompt) {
            event.stopPropagation()
            setPrompt('')
          }
        }}
      />
      <IconAction
        label={t('aibo.request_app_6b5857', 'Request app')}
        type="submit"
        variant="default"
        size="icon-round"
        disabled={!prompt.trim()}
      >
        <ArrowUp />
      </IconAction>
    </form>
  )
}
