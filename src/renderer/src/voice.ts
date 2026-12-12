import { useEffect, useRef, useState, useCallback, type RefObject } from 'react'
import type { Voice } from '../../shared/domain'
import { ipc, type VoiceInfo, type Notify, errorText, useEvents } from './app'
import { sliceAtGraphemeCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

export function useVoices() {
  const [list, setList] = useState<VoiceInfo[]>([])
  useEffect(() => {
    let active = true
    let os: VoiceInfo[] = []
    const update = () => {
      if (!active) return
      const system = (window.speechSynthesis?.getVoices() ?? [])
        .filter((v) => v.localService)
        .map((v) => ({ id: v.voiceURI, label: v.name, lang: v.lang, engine: 'system' as const }))
      setList([...os, ...system])
    }
    update()
    window.speechSynthesis?.addEventListener('voiceschanged', update)
    ipc<{ name: string; lang: string; engine?: 'amadeus' }[]>('voice:list')
      .then((items) => {
        os = items.map((v) => ({
          id: v.name,
          label: v.name,
          lang: v.lang,
          engine: v.engine === 'amadeus' ? 'amadeus' : 'local'
        }))
        update()
      })
      .catch(() => {})
    return () => {
      active = false
      window.speechSynthesis?.removeEventListener('voiceschanged', update)
    }
  }, [])
  return list
}
function speakable(s: string) {
  return sliceAtGraphemeCodeUnitLimit(
    s
      .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g, ' 코드 블록은 화면에서 확인해 주세요. ')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/https?:\/\/\S+/g, ' 링크 ')
      .replace(/[>#*_~|\x60]/g, '')
      .trim(),
    1350
  )
}
export function useSpeaker(defaultVoice: Voice | undefined, notify: Notify) {
  const [speaking, setSpeaking] = useState(false)
  const level = useRef(0),
    token = useRef(0),
    cancel = useRef<() => void>(() => {})
  const source = useRef<AudioContext | null>(null)
  const voiceRef = useRef(defaultVoice)
  voiceRef.current = defaultVoice
  const stop = useCallback(() => {
    token.current++
    cancel.current()
    cancel.current = () => {}
    level.current = 0
    setSpeaking(false)
  }, [])
  useEffect(
    () => () => {
      stop()
      void source.current?.close()
    },
    [stop]
  )
  const speak = useCallback(
    (text: string, v = voiceRef.current) => {
      stop()
      const body = speakable(text)
      if (!v || !body || v.volume === 0) return
      const i = token.current
      const done = () => {
        if (i === token.current) stop()
      }
      const failed = (e: unknown) => {
        if (i === token.current) {
          stop()
          notify(errorText(e))
        }
      }
      setSpeaking(true)
      // A hidden desk can still read aloud for the companion. Its animation frames may be suspended.
      let frame = 0
      try {
        const native =
          v.engine === 'amadeus' ||
          v.engine === 'local' ||
          (!v.voice && window.aibo.platform === 'win32')
        if (native) {
          const audio = source.current ?? (source.current = new AudioContext())
          let play: AudioBufferSourceNode | undefined
          cancel.current = () => {
            clearInterval(frame)
            try {
              play?.stop()
            } catch {}
            play?.disconnect()
            void ipc('voice:stop').catch(() => {})
          }
          void Promise.all([audio.resume(), ipc<Uint8Array>('voice:read', { ...v, text: body })])
            .then(async ([, bytes]) => {
              if (i !== token.current) return
              const samples = await audio.decodeAudioData(new Uint8Array(bytes).buffer)
              if (i !== token.current) return
              play = audio.createBufferSource()
              play.buffer = samples
              if (v.engine === 'amadeus') {
                play.playbackRate.value = v.rate
                play.detune.value = 1200 * Math.log2(v.pitch)
              }
              const amplitude = audio.createAnalyser()
              amplitude.fftSize = 512
              const gain = audio.createGain()
              gain.gain.value = v.volume
              play.connect(amplitude)
              amplitude.connect(gain)
              gain.connect(audio.destination)
              const signal = new Float32Array(amplitude.fftSize)
              const tick = () => {
                if (i !== token.current) return
                amplitude.getFloatTimeDomainData(signal)
                const energy = Math.sqrt(signal.reduce((a, x) => a + x * x, 0) / signal.length)
                level.current = level.current * 0.32 + Math.min(1, energy * 8) * 0.68
              }
              play.onended = () => {
                amplitude.disconnect()
                gain.disconnect()
                done()
              }
              play.start()
              tick()
              frame = window.setInterval(tick, 40)
            })
            .catch(failed)
          return
        }
        const voice = window.speechSynthesis
          ?.getVoices()
          .find(
            (item) =>
              item.localService &&
              (v.voice
                ? item.voiceURI === v.voice
                : item.lang.toLowerCase().startsWith(v.language.split('-')[0].toLowerCase()))
          )
        if (!voice) {
          failed(
            Error(
              '기기에서 이 언어의 목소리를 찾지 못했어요. 제작소의 목소리 설정을 확인해 주세요.'
            )
          )
          return
        }
        const u = new SpeechSynthesisUtterance(body)
        u.voice = voice
        u.lang = voice.lang
        u.rate = v.rate
        u.pitch = v.pitch
        u.volume = v.volume
        let pulse = 0
        u.onstart = u.onboundary = () => {
          pulse = performance.now()
        }
        u.onerror = (e) => {
          if (e.error !== 'interrupted' && e.error !== 'canceled')
            failed(Error('기기 음성 재생을 시작할 수 없어요.'))
          else done()
        }
        u.onend = done
        const tick = () => {
          if (i !== token.current) return
          const now = performance.now()
          level.current = pulse
            ? Math.max(
                0.06,
                Math.min(
                  0.86,
                  Math.abs(Math.sin((now - pulse) * 0.018)) * (now - pulse > 620 ? 0.4 : 0.78)
                )
              )
            : 0
        }
        cancel.current = () => {
          clearInterval(frame)
          window.speechSynthesis.cancel()
        }
        frame = window.setInterval(tick, 40)
        window.speechSynthesis.speak(u)
      } catch (error) {
        failed(error)
      }
    },
    [notify, stop]
  )
  return { speak, stop, speaking, level }
}

/** The desk is the only player. A companion receives just timing and a bounded mouth level. */
export function useCompanionVoice(
  companion: boolean,
  owner: string | undefined,
  chatId: string | undefined,
  playing: boolean,
  level: RefObject<number>
) {
  const small = window.aibo.mode === 'companion'
  const [mirrored, setMirrored] = useState(false)
  const expiry = useRef(0)
  useEvents((e) => {
    if (!small || e.kind !== 'voice-level' || e.owner !== owner || e.chatId !== chatId) return
    clearTimeout(expiry.current)
    level.current = e.playing ? e.level : 0
    setMirrored(e.playing)
    if (e.playing)
      expiry.current = window.setTimeout(() => {
        level.current = 0
        setMirrored(false)
      }, 1500)
  })
  useEffect(() => {
    if (small) {
      level.current = 0
      setMirrored(false)
      return () => clearTimeout(expiry.current)
    }
    if (!companion || !owner || !chatId || !playing) return
    let pending = false
    const post = (active: boolean) => {
      if (pending && active) return
      pending = true
      void ipc('voice:level', {
        owner,
        chatId,
        playing: active,
        level: active ? Math.min(1, Math.max(0, level.current)) : 0
      })
        .catch(() => {})
        .finally(() => {
          pending = false
        })
    }
    post(true)
    const timer = window.setInterval(() => post(true), 40)
    return () => {
      clearInterval(timer)
      post(false)
    }
  }, [companion, owner, chatId, playing, small, level])
  return small ? mirrored : playing
}
