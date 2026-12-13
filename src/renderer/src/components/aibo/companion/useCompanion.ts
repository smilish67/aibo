import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  companionHtml,
  maxDraftLength,
  type CompanionAction,
  type CompanionBridge,
  type CompanionState
} from '../../../../../shared/aibo/companion'

const unavailable = '아마데우스 연결 상태를 읽지 못했어요. Aibo를 다시 열어 주세요.'

async function reviewReply(
  bridge: CompanionBridge,
  current: RefObject<CompanionState | undefined>,
  reviewing: RefObject<boolean>,
  setError: (message: string) => void
): Promise<void> {
  if (reviewing.current) {
    return
  }
  reviewing.current = true
  try {
    const source = companionHtml(await bridge.reply())
    if (current.current?.phase !== 'connected') {
      return
    }
    if (!source) {
      setError('마지막 답변에 완전한 HTML 문서가 없어요. 단일 HTML 문서를 요청해 주세요.')
      return
    }
    setError('')
    window.dispatchEvent(new CustomEvent('aibo-companion-html', { detail: source }))
  } catch {
    setError('답변을 가져오지 못했어요. 답변이 끝난 뒤 다시 시도해 주세요.')
  } finally {
    reviewing.current = false
  }
}

async function runAction(
  bridge: CompanionBridge,
  action: CompanionAction,
  receive: (state: CompanionState) => void,
  setBusy: (busy: boolean) => void,
  setError: (message: string) => void
): Promise<CompanionState | undefined> {
  const withFeedback =
    action.kind !== 'status' && action.kind !== 'restore' && action.kind !== 'dismiss'
  if (withFeedback) {
    setBusy(true)
  }
  if (action.kind !== 'status') {
    setError('')
  }
  try {
    const next = await bridge.run(action)
    receive(next)
    return next
  } catch {
    if (action.kind !== 'status') {
      setError(unavailable)
    }
    return undefined
  } finally {
    if (withFeedback) {
      setBusy(false)
    }
  }
}

export function useCompanion(bridge: CompanionBridge) {
  const [state, setState] = useState<CompanionState>()
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<string[]>([])
  const [retry, setRetry] = useState(false)
  const [busy, setBusy] = useState(false)
  const current = useRef<CompanionState | undefined>(undefined)
  const applying = useRef(false)
  const reviewing = useRef(false)

  const review = useCallback(() => reviewReply(bridge, current, reviewing, setError), [bridge])

  const receive = useCallback(
    (next: CompanionState) => {
      const previous = current.current
      if (previous && next.revision <= previous.revision) {
        return
      }
      current.current = next
      setState(next)
      if (
        previous?.phase === 'connected' &&
        next.phase === 'connected' &&
        next.face.htmlRevision > previous.face.htmlRevision
      ) {
        void review()
      }
    },
    [review]
  )

  const run = useCallback(
    (action: CompanionAction) => runAction(bridge, action, receive, setBusy, setError),
    [bridge, receive]
  )

  useEffect(() => {
    const unsubscribe = bridge.subscribe(receive)
    void run({ kind: 'status' })
    function prepare(event: Event): void {
      if (
        !(event instanceof CustomEvent) ||
        typeof event.detail !== 'string' ||
        !event.detail.trim()
      ) {
        return
      }
      void run({ kind: 'restore' })
      if (event.detail.length > maxDraftLength) {
        setError('초안은 3,000자까지 넣을 수 있어요. 내용을 줄여 다시 시도해 주세요.')
        return
      }
      const text = event.detail
      setDrafts((previous) => [...previous, text])
      setRetry(false)
    }
    window.addEventListener('aibo-companion-draft', prepare)
    return () => {
      current.current = undefined
      unsubscribe()
      window.removeEventListener('aibo-companion-draft', prepare)
    }
  }, [bridge, receive, run])

  useEffect(() => {
    const draft = drafts[0]
    if (!draft || retry || applying.current || !state?.panel || state.phase !== 'connected') {
      return
    }
    applying.current = true
    void run({ kind: 'draft', text: draft }).then((result) => {
      applying.current = false
      if (result?.phase === 'connected' && !result.error) {
        setDrafts((previous) => (previous[0] === draft ? previous.slice(1) : previous))
      } else {
        setRetry(true)
      }
    })
  }, [drafts, retry, run, state?.panel, state?.phase])

  return {
    state,
    run,
    review,
    error,
    draft: drafts.join('\n'),
    busy,
    retry,
    retryDraft: () => setRetry(false),
    clearDraft: () => setDrafts([])
  }
}
