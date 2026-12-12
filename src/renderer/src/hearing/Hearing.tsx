import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { LoaderCircle, Mic, Pause, Square } from 'lucide-react'
import { hear, micError, watchCapture, type MicPhase } from './microphone'
import './hearing.css'

export { HearingSettings } from './HearingSettings'

export interface MicButtonProps {
  onText: (text: string) => void
  notify: (text: string) => void
  onListening?: (active: boolean) => void
  onEnd?: () => void
  disabled?: boolean
  deviceId?: string
  continuous?: boolean
  busy?: boolean
}

const labels: Record<MicPhase, string> = {
  idle: '마이크로 입력',
  paused: '대화가 끝나면 다시 듣기',
  opening: '마이크 준비 중',
  listening: '말씀하세요',
  voice: '듣고 있어요',
  decoding: '음성 인식 중'
}

export function MicButton(props: MicButtonProps) {
  const latest = useRef(props)
  latest.current = props
  const { disabled, busy, continuous, deviceId } = props
  const [requested, setRequested] = useState(false)
  const [cycle, setCycle] = useState(0)
  const [phase, setPhase] = useState<MicPhase>('idle')
  const active = useRef(false)
  const run = useRef<AbortController | null>(null)
  const waiting = useRef(false)

  const finish = useCallback(() => {
    if (!active.current) return
    active.current = false
    waiting.current = false
    run.current?.abort()
    run.current = null
    setRequested(false)
    setPhase('idle')
    latest.current.onEnd?.()
  }, [])

  useLayoutEffect(() => watchCapture(finish), [finish])
  useLayoutEffect(
    () => () => {
      run.current?.abort()
      if (active.current) latest.current.onEnd?.()
      active.current = false
    },
    []
  )

  useLayoutEffect(() => {
    if (!requested || !active.current) return
    if (disabled || document.hidden || (busy && !continuous)) {
      finish()
      return
    }
    if (busy) {
      waiting.current = true
      setPhase('paused')
      return
    }
    const control = new AbortController()
    run.current = control
    const live = () => !control.signal.aborted && active.current && run.current === control
    const begin = async () => {
      if (!live()) return
      waiting.current = false
      try {
        const text = await hear(deviceId, control.signal, {
          phase(current) {
            if (live()) setPhase(current)
          },
          listening(on) {
            if (run.current === control) latest.current.onListening?.(on)
          }
        })
        if (!live() || latest.current.busy || latest.current.disabled || document.hidden) return
        if (text) latest.current.onText(text)
        else if (!continuous)
          latest.current.notify('말소리를 정확히 인식하지 못했어요. 다시 말씀해 주세요.')
        if (!live()) return
        if (continuous) {
          waiting.current = true
          setPhase('paused')
          setCycle((i) => i + 1)
        } else finish()
      } catch (error) {
        if (!live()) return
        latest.current.notify(micError(error))
        finish()
      }
    }
    // Let the output device tail settle before opening a fresh microphone stream.
    const timer = setTimeout(() => void begin(), waiting.current ? 400 : 0)
    return () => {
      clearTimeout(timer)
      control.abort()
      if (run.current === control) run.current = null
    }
  }, [requested, deviceId, busy, disabled, continuous, cycle, finish])

  function toggle() {
    if (active.current) {
      finish()
      return
    }
    if (disabled || busy || document.hidden) return
    active.current = true
    setRequested(true)
    setPhase('opening')
  }

  const caption = requested
    ? labels[phase] + ' · 듣기 종료'
    : continuous
      ? '연속 듣기 시작'
      : labels.idle
  const Icon =
    phase === 'decoding' || phase === 'opening'
      ? LoaderCircle
      : phase === 'paused'
        ? Pause
        : requested
          ? Square
          : Mic
  return (
    <button
      type="button"
      onClick={toggle}
      title={caption}
      aria-label={caption}
      aria-pressed={requested}
      className="icon-button ah-mic"
      data-phase={phase}
      disabled={!requested && !!(disabled || busy)}
    >
      <Icon size={18} aria-hidden />
    </button>
  )
}
