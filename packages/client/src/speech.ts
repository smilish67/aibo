import { useCallback, useEffect, useRef, useState } from 'react'
import { VoiceFrame, type Emotion, type CharacterManifest } from '@aibo/protocol'
import { workspacePath } from './transport.ts'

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

export async function playVoice(
  workspaceId: string,
  input: { text: string; handle: string; emotion: Emotion; voice?: CharacterManifest['voice'] },
  onFrame: (frame: VoiceFrame) => void,
  signal: AbortSignal
) {
  const ctx = await enableAudio()
  const sessionId = crypto.randomUUID()
  const response = await fetch(workspacePath(workspaceId) + '/voice/speak', {
    method: 'POST',
    body: JSON.stringify({ ...input, sessionId }),
    headers: { 'Content-Type': 'application/json' },
    signal
  })
  let start = -1,
    end = 0,
    complete = false
  const frames: VoiceFrame[] = []
  const sources = new Set<AudioBufferSourceNode>()
  let tick = 0
  const stop = () => {
    cancelAnimationFrame(tick)
    for (const s of sources) s.stop()
    sources.clear()
  }
  signal.addEventListener('abort', stop, { once: true })
  const update = () => {
    if (signal.aborted) return
    const elapsed = (ctx.currentTime - start) * 1000
    if (start >= 0) while (frames.length && frames[0]!.tsMs <= elapsed) onFrame(frames.shift()!)
    if (!complete || sources.size) tick = requestAnimationFrame(update)
  }
  tick = requestAnimationFrame(update)
  try {
    for await (const data of records(response)) {
      signal.throwIfAborted()
      if (data.sessionId !== sessionId) throw Error('invalid_voice_stream')
      if (data.type === 'voice:frame') {
        frames.push(VoiceFrame.parse(data))
        continue
      }
      if (data.type !== 'voice:audio' || data.format !== 'wav') throw Error('invalid_voice_stream')
      const audio = Uint8Array.from(atob(data.data), (c) => c.charCodeAt(0))
      const decoded = await ctx.decodeAudioData(audio.buffer)
      signal.throwIfAborted()
      const source = ctx.createBufferSource()
      source.buffer = decoded
      source.connect(ctx.destination)
      if (start < 0) start = end = ctx.currentTime + 0.1
      if (ctx.currentTime > end) {
        start += ctx.currentTime - end
        end = ctx.currentTime
      }
      sources.add(source)
      source.onended = () => {
        sources.delete(source)
        source.disconnect()
      }
      source.start(end)
      end += decoded.duration
    }
    complete = true
    if (start < 0) throw Error('empty_voice')
    while (sources.size && !signal.aborted) await new Promise((done) => setTimeout(done, 25))
    signal.throwIfAborted()
    for (const f of frames.splice(0)) onFrame(f)
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}

export function useSpeech(workspaceId: string) {
  const [frame, setFrame] = useState<VoiceFrame | null>(null)
  const [caption, setCaption] = useState('')
  const [playing, setPlaying] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const stop = useCallback(() => {
    controller.current?.abort()
    controller.current = null
    setPlaying(false)
    setFrame(null)
  }, [])
  useEffect(() => {
    setCaption('')
    stop()
    return () => controller.current?.abort()
  }, [workspaceId, stop])
  const speak = useCallback(
    async (input: Parameters<typeof playVoice>[1]) => {
      stop()
      const current = (controller.current = new AbortController())
      setPlaying(true)
      setCaption('')
      try {
        await playVoice(
          workspaceId,
          input,
          (f) => {
            setFrame(f)
            if (f.captionDelta) setCaption((text) => text + f.captionDelta)
          },
          current.signal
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
export async function transcribe(
  workspaceId: string,
  file: Blob,
  signal?: AbortSignal
): Promise<string> {
  const data = new FormData()
  data.set('file', file, 'microphone')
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
