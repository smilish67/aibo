import { useCallback, useEffect, useRef, useState } from 'react'
import { workspacePath } from './transport.ts'
import { enableAudio } from './speech.ts'

// Open-microphone conversation. Sound is measured on this PC and only a finished
// sentence goes to the local recognizer. Nothing is kept afterwards.
const block = 2048
const lead = 0.35
const limit = 25

export function wav(chunks: Float32Array[], rate: number) {
  const length = chunks.reduce((n, c) => n + c.length, 0)
  const view = new DataView(new ArrayBuffer(44 + length * 2))
  const tag = (at: number, text: string) =>
    [...text].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  tag(0, 'RIFF')
  view.setUint32(4, 36 + length * 2, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, length * 2, true)
  let at = 44
  for (const chunk of chunks)
    for (const value of chunk) {
      view.setInt16(at, Math.max(-1, Math.min(1, value)) * 32767, true)
      at += 2
    }
  return new Blob([view.buffer], { type: 'audio/wav' })
}

/** Finds sentences in a stream of blocks. Pure, so it can be tested with numbers. */
export function listener(rate: number) {
  const seconds = block / rate
  let floor = 0.006
  let loud = 0
  let quiet = 0
  let speaking = false
  let taken: Float32Array[] = []
  return {
    /** `over` means Aibo is talking: its own voice must not count as the user's. */
    push(
      samples: Float32Array,
      over: boolean
    ): { event?: 'start' | 'sure' | 'end' | 'dropped'; level: number; audio?: Float32Array[] } {
      let sum = 0
      for (const s of samples) sum += s * s
      const rms = Math.sqrt(sum / samples.length)
      const gate = Math.max(floor * (over ? 5 : 3), over ? 0.03 : 0.012)
      const voiced = rms > (speaking ? gate * 0.6 : gate)
      if (!speaking)
        floor = rms < floor ? floor * 0.7 + rms * 0.3 : Math.min(0.05, floor * 1.004 + 0.00001)
      taken.push(samples)
      const level = Math.min(1, rms / 0.12)
      if (!speaking) {
        loud = voiced ? loud + 1 : Math.max(0, loud - 1)
        while (taken.length * seconds > lead + loud * seconds) taken.shift()
        if (loud * seconds < (over ? 0.25 : 0.12)) return { level }
        speaking = true
        quiet = 0
        return { event: 'start', level }
      }
      if (voiced) {
        loud++
        quiet = 0
        if (Math.abs(loud * seconds - 0.3) < seconds / 2) return { event: 'sure', level }
      } else quiet++
      if (quiet * seconds < 0.75 && taken.length * seconds < limit) return { level }
      const audio = taken
      const enough = loud * seconds >= 0.25
      taken = []
      loud = quiet = 0
      speaking = false
      return enough ? { event: 'end', level, audio } : { event: 'dropped', level }
    }
  }
}

export type Ears = 'off' | 'opening' | 'on' | 'hearing' | 'writing'
export function useEars(
  workspaceId: string,
  on: {
    /** Aibo is speaking now. */
    talking: () => boolean
    /** The user is certainly speaking. Stop talking over them. */
    heard: () => void
    /** Where the words belong. They must not follow the user somewhere else. */
    place: string
    said: (text: string, place: string, offAtStart?: boolean) => void
    /** Asked as somebody begins to speak: whether their hands are off. */
    began?: () => boolean
  }
) {
  const [state, set] = useState<Ears>('off')
  const [problem, warn] = useState<'' | 'permission' | 'recognizer'>('')
  const level = useRef<HTMLElement | null>(null)
  const latest = useRef(on)
  latest.current = on
  const close = useRef<(() => void) | null>(null)
  const stop = useCallback(() => {
    close.current?.()
    close.current = null
    set('off')
  }, [])
  const start = useCallback(async () => {
    if (close.current) return
    const cancel = new AbortController()
    const release: (() => void)[] = [() => cancel.abort()]
    const end = () => release.splice(0).forEach((f) => f())
    close.current = end
    warn('')
    set('opening')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      })
      release.push(() => stream.getTracks().forEach((t) => t.stop()))
      if (cancel.signal.aborted) return end()
      const ctx = await enableAudio()
      if (cancel.signal.aborted) return end()
      const source = ctx.createMediaStreamSource(stream)
      const tap = ctx.createScriptProcessor(block, 1, 1)
      const ear = listener(ctx.sampleRate)
      let writing = 0
      let offAtStart: boolean | undefined
      const settle = () => !cancel.signal.aborted && set(writing ? 'writing' : 'on')
      tap.onaudioprocess = ({ inputBuffer }) => {
        const over = latest.current.talking()
        const r = ear.push(inputBuffer.getChannelData(0).slice(), over)
        level.current?.style.setProperty('--level', r.level.toFixed(2))
        if (r.event === 'start') {
          offAtStart = latest.current.began?.()
          set('hearing')
        }
        if (r.event === 'sure' || (r.event === 'start' && over)) latest.current.heard()
        if (r.event === 'dropped') settle()
        if (r.event !== 'end') return
        writing++
        const { place } = latest.current
        const off = offAtStart
        settle()
        const form = new FormData()
        form.set('file', wav(r.audio!, ctx.sampleRate), 'speech.wav')
        void fetch(workspacePath(workspaceId) + '/voice/transcribe', {
          method: 'POST',
          body: form,
          signal: cancel.signal
        })
          .then(async (res) => {
            if (!res.ok) throw Error('recognizer')
            const { text } = await res.json()
            warn('')
            if (typeof text === 'string' && text.trim()) latest.current.said(text.trim(), place, off)
          })
          .catch(() => !cancel.signal.aborted && warn('recognizer'))
          .finally(() => {
            writing--
            settle()
          })
      }
      source.connect(tap)
      tap.connect(ctx.destination)
      release.push(() => {
        tap.onaudioprocess = null
        source.disconnect()
        tap.disconnect()
      })
      for (const track of stream.getTracks())
        track.addEventListener('ended', () => close.current === end && stop(), { signal: cancel.signal })
      set('on')
    } catch {
      const left = cancel.signal.aborted
      end()
      if (close.current === end) close.current = null
      if (left) return
      warn('permission')
      set('off')
    }
  }, [workspaceId, stop])
  useEffect(() => stop, [stop, workspaceId])
  return { state, problem, start, stop, level }
}
