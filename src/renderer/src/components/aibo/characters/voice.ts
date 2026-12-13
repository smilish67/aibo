import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'

export type VoiceSettings = { uri: string; rate: number; pitch: number }
export const defaultVoice: VoiceSettings = { uri: '', rate: 1, pitch: 1 }

function synthesis(): SpeechSynthesis | undefined {
  try {
    return typeof window.SpeechSynthesisUtterance === 'function'
      ? window.speechSynthesis
      : undefined
  } catch {
    return undefined
  }
}

function localVoices(engine: SpeechSynthesis | undefined): SpeechSynthesisVoice[] {
  try {
    const voices = engine?.getVoices() ?? []
    const seen = new Set<string>()
    const duplicate = new Set<string>()
    for (const voice of voices) {
      if (seen.has(voice.voiceURI)) {
        duplicate.add(voice.voiceURI)
      }
      seen.add(voice.voiceURI)
    }
    return voices.filter(
      (voice) =>
        voice.localService === true && voice.voiceURI.trim() && !duplicate.has(voice.voiceURI)
    )
  } catch {
    return []
  }
}

export function useLocalVoices(): { voices: SpeechSynthesisVoice[]; refresh: () => void } {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const refresh = useCallback(() => {
    const local = localVoices(synthesis())
    const korean = (v: SpeechSynthesisVoice) => Number(/^ko(?:[-_]|$)/i.test(v.lang))
    setVoices(local.sort((a, b) => korean(b) - korean(a) || a.name.localeCompare(b.name, 'ko')))
  }, [])
  useEffect(() => {
    const engine = synthesis()
    engine?.addEventListener('voiceschanged', refresh)
    refresh()
    return () => engine?.removeEventListener('voiceschanged', refresh)
  }, [refresh])
  return { voices, refresh }
}

type Playback = { speaking: boolean; intensity: number; error?: string }
const idle: Playback = { speaking: false, intensity: 0 }

// Web Speech has one queue per window. Only its current owner may cancel it.
let interrupt: (() => void) | undefined

export function useVoice(): Playback & {
  speak: (config: VoiceSettings, text: string) => void
  stop: () => void
} {
  const t = useTranslate()
  const [state, setState] = useState(idle)
  const active = useRef<(() => void) | undefined>(undefined)
  const stop = useCallback(() => {
    active.current?.()
    setState(idle)
  }, [])
  useLayoutEffect(() => stop, [stop])

  const speak = useCallback(
    (config: VoiceSettings, text: string): void => {
      const engine = synthesis()
      const voice = localVoices(engine).find((item) => item.voiceURI === config.uri)
      const unavailable = t(
        'aibo.voice_lab_missing',
        'Choose an available local voice on this device.'
      )
      const failed = t('aibo.voice_lab_failed', 'Playback failed. Check the voice and try again.')
      if (!engine || !voice || !text.trim()) {
        stop()
        setState({
          ...idle,
          error:
            !engine || !voice
              ? unavailable
              : t('aibo.voice_lab_empty', 'Enter some text to hear it.')
        })
        return
      }
      if (![config.rate, config.pitch].every((n) => Number.isFinite(n) && n >= 0.5 && n <= 2)) {
        stop()
        setState({ ...idle, error: failed })
        return
      }
      if (!interrupt && (engine.speaking || engine.pending || engine.paused)) {
        setState({
          ...idle,
          error: t('aibo.voice_lab_busy', 'Another voice is playing. Stop it and try again.')
        })
        return
      }
      interrupt?.()
      let frame = 0
      let started = false
      let anchor = 0
      let last = 0
      const cancel = (): void => finish(true)
      const finish = (abort: boolean, error?: string): void => {
        if (active.current !== cancel) {
          return
        }
        active.current = undefined
        interrupt = undefined
        window.clearTimeout(timeout)
        window.cancelAnimationFrame(frame)
        engine.removeEventListener('voiceschanged', verify)
        document.removeEventListener('visibilitychange', hide)
        window.removeEventListener('pagehide', cancel)
        setState(error ? { ...idle, error } : idle)
        if (abort) {
          try {
            engine.cancel()
          } catch {
            setState({ ...idle, error: failed })
          }
        }
      }
      const hide = (): void => {
        if (document.hidden) {
          cancel()
        }
      }
      const verify = (): void => {
        if (
          !localVoices(engine).some(
            (item) =>
              item.voiceURI === config.uri && item.name === voice.name && item.lang === voice.lang
          )
        ) {
          finish(true, unavailable)
        }
      }
      // The engine exposes word boundaries, not an audio stream. Animate only during playback.
      const animate = (now: number): void => {
        if (active.current !== cancel || !started) {
          return
        }
        if (now - last >= 65) {
          last = now
          const phase = ((now - anchor) * config.rate) / 1000
          const intensity = 0.5 + 0.34 * Math.cos(phase * 27) + 0.14 * Math.cos(phase * 13)
          setState({ speaking: true, intensity })
        }
        frame = window.requestAnimationFrame(animate)
      }
      const start = (): void => {
        if (active.current !== cancel || started) {
          return
        }
        started = true
        window.clearTimeout(timeout)
        anchor = performance.now()
        setState({ speaking: true, intensity: 0.7 })
        frame = window.requestAnimationFrame(animate)
      }
      active.current = interrupt = cancel
      const timeout = window.setTimeout(() => finish(true, failed), 8000)
      try {
        const utterance = new window.SpeechSynthesisUtterance(text)
        utterance.voice = voice
        if (utterance.voice?.localService !== true || utterance.voice.voiceURI !== config.uri) {
          finish(false, unavailable)
          return
        }
        utterance.lang = voice.lang
        utterance.rate = config.rate
        utterance.pitch = config.pitch
        utterance.onstart = utterance.onresume = start
        utterance.onboundary = () => {
          anchor = performance.now()
        }
        utterance.onpause = () => {
          if (active.current !== cancel) {
            return
          }
          started = false
          window.cancelAnimationFrame(frame)
          setState({ speaking: true, intensity: 0 })
        }
        utterance.onend = () => finish(false)
        utterance.onerror = () => finish(false, failed)
        engine.addEventListener('voiceschanged', verify)
        document.addEventListener('visibilitychange', hide)
        window.addEventListener('pagehide', cancel)
        setState({ speaking: true, intensity: 0 })
        engine.speak(utterance)
      } catch {
        finish(true, failed)
      }
    },
    [stop, t]
  )
  return { ...state, speak, stop }
}
