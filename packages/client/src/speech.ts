import { useCallback, useEffect, useRef, useState } from 'react'
import { VoiceFrame, type Emotion, type CharacterManifest } from '@aibo/protocol'
import { language } from '@aibo/words'
import { workspacePath } from './transport.ts'
import { spokenAnswer } from './answer-voice.ts'
import { everyFrame } from './beat.ts'

let context: AudioContext | undefined
export async function enableAudio() {
  if (!context || context.state === 'closed') context = new AudioContext()
  if (context.state !== 'running') await context.resume()
  return context
}

async function* records(response: Response) {
  if (!response.ok || !response.body) throw Error('voice_unavailable')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      buffer += value ?? ''
      const chunks = buffer.split('\n')
      buffer = done ? '' : chunks.pop()!
      for (const line of chunks) if (line.trim()) yield JSON.parse(line)
      if (done) break
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export type SpeechReceipt = {
  state: 'ended' | 'interrupted' | 'unavailable'
  playedMs: number
  durationMs?: number
  heard?: string
  estimated?: boolean
}

// Both voice backends distribute captions over frames, without word alignment.
// Bound the estimate by matching deltas and only return complete words.
function partialSpeech(text: string, captions: VoiceFrame[], playedMs: number, durationMs?: number) {
  if (!playedMs) return
  let limit = 0
  for (const frame of captions) {
    if (frame.tsMs >= playedMs || !text.startsWith(frame.captionDelta, limit)) break
    limit += frame.captionDelta.length
  }
  if (!captions.length || limit === text.length) {
    // A single up-front caption gives no partial timing. Wait for the full
    // duration before estimating by proportion and allow for uneven pacing.
    if (!durationMs) return
    const segments = Array.from(new Intl.Segmenter(language()).segment(text))
    const count = Math.floor((segments.length * playedMs * 0.8) / durationMs)
    limit = segments[count]?.index ?? 0
  }
  let boundary = 0
  for (const word of new Intl.Segmenter(language(), { granularity: 'word' }).segment(text)) {
    const end = word.index + word.segment.length
    if (end > limit) break
    if (word.isWordLike) boundary = end
  }
  if (boundary && boundary < text.trimEnd().length) return text.slice(0, boundary)
}

export async function playVoice(
  workspaceId: string,
  input: { text: string; handle: string; emotion: Emotion; voice?: CharacterManifest['voice'] },
  onFrame: (frame: VoiceFrame) => void,
  signal: AbortSignal,
  onReceipt?: (receipt: SpeechReceipt) => void
) {
  const text = input.text
  let ctx: AudioContext | undefined
  let duration = 0
  let end = 0
  let complete = false
  let finished = false
  let drained: (() => void) | undefined
  const frames: VoiceFrame[] = []
  const captions: VoiceFrame[] = []
  const sources = new Set<AudioBufferSourceNode>()
  let rest = () => {}
  // end includes the initial lead-in and any underruns. Only the scheduled
  // audio contributes to duration, so progress freezes in a gap.
  const played = () => Math.max(0, duration - Math.max(0, end - (ctx?.currentTime ?? 0)))
  const finish = (state: SpeechReceipt['state']) => {
    if (finished) return
    finished = true
    signal.removeEventListener('abort', interrupt)
    const elapsed = played()
    if (complete && (!sources.size || elapsed >= duration)) state = 'ended'
    rest()
    for (const source of sources) {
      source.onended = null
      source.stop()
      source.disconnect()
    }
    sources.clear()
    drained?.()
    if (!onReceipt) return
    const playedMs = Math.round((state === 'ended' ? duration : elapsed) * 1000)
    const receipt: SpeechReceipt = { state, playedMs }
    if (complete) receipt.durationMs = Math.round(duration * 1000)
    if (state !== 'ended') {
      const heard = partialSpeech(text, captions, playedMs, receipt.durationMs)
      if (heard) {
        receipt.heard = heard
        receipt.estimated = true
      }
    }
    try {
      onReceipt(receipt)
    } catch {
      // Observer failures must not prevent stop or replacement.
    }
  }
  const interrupt = () => finish('interrupted')
  const update = () => {
    const elapsed = played() * 1000
    while (!finished && elapsed > 0 && frames.length && frames[0]!.tsMs <= elapsed)
      onFrame(frames.shift()!)
  }
  signal.addEventListener('abort', interrupt, { once: true })
  try {
    signal.throwIfAborted()
    // Before the first touch a browser keeps the sound shut. The words do not wait for it.
    ctx = await Promise.race([
      enableAudio(),
      new Promise<undefined>((resolve) => setTimeout(resolve, 1200))
    ])
    signal.throwIfAborted()
    if (!ctx) throw Error('sound_shut')
    const sessionId = crypto.randomUUID()
    const response = await fetch(workspacePath(workspaceId) + '/voice/speak', {
      method: 'POST',
      body: JSON.stringify({ ...input, sessionId }),
      headers: { 'Content-Type': 'application/json' },
      signal
    })
    signal.throwIfAborted()
    rest = everyFrame(update)
    for await (const data of records(response)) {
      signal.throwIfAborted()
      if (data.sessionId !== sessionId) throw Error('invalid_voice_stream')
      if (data.type === 'voice:frame') {
        const frame = VoiceFrame.parse(data)
        frames.push(frame)
        if (onReceipt && frame.captionDelta) captions.push(frame)
        continue
      }
      if (data.type !== 'voice:audio' || data.format !== 'wav') throw Error('invalid_voice_stream')
      const audio = Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0))
      const decoded = await ctx.decodeAudioData(audio.buffer)
      signal.throwIfAborted()
      const source = ctx.createBufferSource()
      source.buffer = decoded
      source.connect(ctx.destination)
      const start = duration ? Math.max(ctx.currentTime, end) : ctx.currentTime + 0.1
      source.onended = () => {
        if (!sources.delete(source)) return
        source.disconnect()
        if (!sources.size) drained?.()
      }
      source.start(start)
      sources.add(source)
      end = start + decoded.duration
      duration += decoded.duration
    }
    signal.throwIfAborted()
    if (!duration) throw Error('empty_voice')
    complete = true
    if (sources.size)
      await new Promise<void>((resolve) => {
        drained = resolve
      })
    signal.throwIfAborted()
    for (const f of frames) {
      signal.throwIfAborted()
      onFrame(f)
    }
  } finally {
    finish(signal.aborted ? 'interrupted' : 'unavailable')
  }
}

export function useSpeech(workspaceId: string) {
  const [frame, setFrame] = useState<VoiceFrame | null>(null)
  const [caption, setCaption] = useState('')
  const [playing, setPlaying] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const stop = useCallback(() => {
    const current = controller.current
    controller.current = null
    setPlaying(false)
    setFrame(null)
    current?.abort()
  }, [])
  useEffect(() => {
    setCaption('')
    stop()
    return () => controller.current?.abort()
  }, [workspaceId, stop])
  const speak = useCallback(
    async (input: Parameters<typeof playVoice>[1], onReceipt?: (receipt: SpeechReceipt) => void) => {
      const previous = controller.current
      const current = (controller.current = new AbortController())
      setFrame(null)
      setPlaying(true)
      setCaption('')
      previous?.abort()
      try {
        await playVoice(
          workspaceId,
          input.voice || input.emotion !== 'neutral' ? input : { ...input, ...spokenAnswer(input.text) },
          (f) => {
            setFrame(f)
            if (f.captionDelta) setCaption((text) => text + f.captionDelta)
          },
          current.signal,
          onReceipt
        )
      } catch (error) {
        if (!current.signal.aborted) throw error
      } finally {
        if (controller.current === current) stop()
      }
    },
    [workspaceId, stop]
  )
  return { frame, caption, playing, stop, speak }
}
// MediaRecorder outputs WebM on Chromium and usually MP4 on WebKit.
// Decode in the same browser and send one portable PCM16 channel to STT.
export async function microphoneWav(recording: Blob, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (!recording.size || recording.size > 12 * 1024 * 1024) throw Error('invalid_recording')
  const rate = 16000
  const decoder = new OfflineAudioContext(1, 1, rate)
  const decoded = await decoder.decodeAudioData(await recording.arrayBuffer())
  signal?.throwIfAborted()
  if (!decoded.length || decoded.duration > 120 || decoded.numberOfChannels > 8)
    throw Error('invalid_recording')
  const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) => decoded.getChannelData(i))
  const bytes = new ArrayBuffer(44 + decoded.length * 2)
  const view = new DataView(bytes)
  const tag = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
  }
  tag(0, 'RIFF')
  view.setUint32(4, bytes.byteLength - 8, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, decoded.sampleRate, true)
  view.setUint32(28, decoded.sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, decoded.length * 2, true)
  for (let i = 0; i < decoded.length; i++) {
    let value = 0
    for (const channel of channels) value += channel[i]
    const sample = Math.min(1, Math.max(-1, value / channels.length))
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true)
  }
  return new Blob([bytes], { type: 'audio/wav' })
}
export async function transcribe(
  workspaceId: string,
  file: Blob,
  signal?: AbortSignal
): Promise<string> {
  const data = new FormData()
  data.set('file', await microphoneWav(file, signal), 'microphone.wav')
  const response = await fetch(workspacePath(workspaceId) + '/voice/transcribe', {
    method: 'POST',
    body: data,
    signal
  })
  if (!response.ok) throw Error('voice_unavailable')
  const { text } = await response.json()
  if (typeof text !== 'string') throw Error('invalid_transcript')
  return text
}
