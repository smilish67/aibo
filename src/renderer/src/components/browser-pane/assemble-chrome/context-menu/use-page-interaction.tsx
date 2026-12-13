import { lazy, Suspense, useLayoutEffect, useRef, useState } from 'react'
import type { BrowserChromeShortcutScope } from '../../describe-page/browser-page-types'
import type { BrowserQuote } from './browser-quote'

const WebClipReview = lazy(() =>
  import('@/components/aibo/web-clip/WebClipReview').then(({ WebClipReview }) => ({
    default: WebClipReview
  }))
)

type Input = {
  isActive: boolean
  worktreeId: string
  driverLocked: boolean
  shortcutScope: BrowserChromeShortcutScope
  canQuote: boolean
}

export function usePageInteraction({
  worktreeId,
  isActive,
  driverLocked,
  shortcutScope,
  canQuote
}: Input) {
  const [quote, setQuote] = useState<BrowserQuote>()
  const acceptsInput = isActive && !quote
  const chromeShortcutScope: BrowserChromeShortcutScope = quote ? 'inactive' : shortcutScope
  const isActiveRef = useRef(acceptsInput)
  useLayoutEffect(() => {
    isActiveRef.current = acceptsInput
  }, [acceptsInput])

  useLayoutEffect(() => {
    if (!quote) {
      return
    }
    if (!canQuote || quote.worktreeId !== worktreeId) {
      setQuote(undefined)
      return
    }
    const stop = quote.watch(() => setQuote((current) => (current === quote ? undefined : current)))
    return () => stop()
  }, [quote, canQuote, worktreeId])

  return {
    inputLocked: driverLocked || !!quote,
    acceptsInput,
    isActiveRef,
    chromeShortcutScope,
    onReviewQuote: canQuote && !quote ? setQuote : undefined,
    review:
      quote && canQuote && quote.worktreeId === worktreeId ? (
        <Suspense fallback={null}>
          <WebClipReview
            clip={quote.clip}
            worktreeId={quote.worktreeId}
            valid={quote.valid}
            onClose={() => setQuote(undefined)}
          />
        </Suspense>
      ) : null
  }
}
