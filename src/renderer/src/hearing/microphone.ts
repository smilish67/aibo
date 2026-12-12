import type {} from '../../../shared/bridge'
import { AUDIO_RATE, SpeechFrames } from '../../../shared/hearing'

export type MicPhase = 'idle' | 'paused' | 'opening' | 'listening' | 'voice' | 'decoding'

export function micError(error: unknown): string {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
        return '마이크 권한을 허용한 뒤 다시 눌러 주세요.'
      case 'OverconstrainedError':
      case 'NotFoundError':
        return '마이크를 찾을 수 없어요. 설정에서 입력 장치를 다시 선택하세요.'
      case 'NotReadableError':
        return '마이크를 열지 못했어요. 다른 앱의 마이크 사용 여부를 확인하세요.'
      case 'TimeoutError':
        return '마이크를 여는 시간이 초과됐어요. 권한과 연결 상태를 확인하세요.'
      default:
        return '마이크 입력을 시작하지 못했어요. 설정을 확인하세요.'
    }
  }
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+':\s*(?:\w*Error:\s*)?/, '')
    : '마이크 입력을 처리하지 못했어요.'
}

function release(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.onended = null
    track.stop()
  }
}

async function untilAbort<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted()
  let abort!: () => void
  const stopped = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    return await Promise.race([request, stopped])
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

/** A hidden desk has no visible microphone controls. Returning never starts a new capture. */
export function watchCapture(stop: () => void): () => void {
  const visibility = () => {
    if (document.hidden) stop()
  }
  const off = window.aibo.on((event) => {
    if (event.kind === 'capture' && event.type === 'stop') stop()
  })
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pagehide', stop)
  return () => {
    off()
    document.removeEventListener('visibilitychange', visibility)
    window.removeEventListener('pagehide', stop)
  }
}

/** getUserMedia itself cannot be aborted. A late grant must release its tracks immediately. */
async function microphone(deviceId: string | undefined, signal: AbortSignal): Promise<MediaStream> {
  signal.throwIfAborted()
  if (document.hidden) throw new Error('창을 열고 마이크를 다시 눌러 주세요.')
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error('이 창에서는 마이크를 사용할 수 없어요.')
  await window.aibo.invoke('window:mic')
  signal.throwIfAborted()
  const request = navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      ...(deviceId && { deviceId: { exact: deviceId } })
    },
    video: false
  })
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    request
      .then((stream) => {
        if (signal.aborted) {
          release(stream)
          return
        }
        resolve(stream)
      }, reject)
      .finally(() => signal.removeEventListener('abort', abort))
  })
}

export async function microphones(signal: AbortSignal): Promise<MediaDeviceInfo[]> {
  const visible = new AbortController()
  const off = watchCapture(() => visible.abort())
  const request = AbortSignal.any([signal, visible.signal, AbortSignal.timeout(30_000)])
  let stream: MediaStream | undefined
  try {
    stream = await microphone(undefined, request)
    request.throwIfAborted()
    return (await untilAbort(navigator.mediaDevices.enumerateDevices(), request)).filter(
      (d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default'
    )
  } finally {
    off()
    if (stream) release(stream)
  }
}

interface Callbacks {
  phase: (phase: MicPhase) => void
  listening: (active: boolean) => void
}

async function collect(
  deviceId: string | undefined,
  signal: AbortSignal,
  events: Callbacks
): Promise<Uint8Array> {
  const ready = AbortSignal.any([signal, AbortSignal.timeout(30_000)])
  const stream = await microphone(deviceId, ready)
  let context: AudioContext | undefined
  let source: MediaStreamAudioSourceNode | undefined
  let node: AudioWorkletNode | undefined
  let listening = false
  let released = false
  let stop: ReturnType<typeof setTimeout> | undefined
  const releaseAll = () => {
    if (released) return
    released = true
    release(stream)
    clearTimeout(stop)
    if (node) {
      node.port.onmessage = null
      node.port.close()
      node.disconnect()
    }
    source?.disconnect()
    if (context && context.state !== 'closed') void context.close().catch(() => {})
    if (listening) {
      listening = false
      events.listening(false)
    }
  }
  signal.addEventListener('abort', releaseAll, { once: true })
  try {
    ready.throwIfAborted()
    try {
      context = new AudioContext({ sampleRate: AUDIO_RATE })
    } catch {
      context = new AudioContext()
    }
    if (!context.audioWorklet) throw new Error('이 환경에서는 로컬 마이크 입력을 시작할 수 없어요.')
    await untilAbort(
      context.audioWorklet.addModule(new URL('capture.worklet.js', window.location.href)),
      ready
    )
    ready.throwIfAborted()
    source = context.createMediaStreamSource(stream)
    node = new AudioWorkletNode(context, 'aibo-hearing', {
      numberOfInputs: 1,
      numberOfOutputs: 0,
      channelCount: 1,
      channelCountMode: 'explicit'
    })
    source.connect(node)
    await untilAbort(context.resume(), ready)
    ready.throwIfAborted()
    const mic = node
    return await new Promise<Uint8Array>((resolve, reject) => {
      let detector = new SpeechFrames()
      let previous = 'quiet'
      const lost = () => reject(new Error('마이크가 연결 해제됐어요. 입력 장치를 확인해 주세요.'))
      const abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      const disconnect = () => signal.removeEventListener('abort', abort)
      for (const track of stream.getAudioTracks()) {
        if (track.readyState === 'ended') {
          lost()
          return
        }
        track.onended = lost
      }
      mic.onprocessorerror = lost
      function waitForVoice() {
        clearTimeout(stop)
        stop = setTimeout(() => reject(new Error('말소리를 듣지 못해 마이크를 껐어요.')), 60_000)
      }
      mic.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (signal.aborted) return
        const state = detector.push(event.data)
        if (state === 'voice' && previous !== 'voice') {
          clearTimeout(stop)
          stop = setTimeout(
            () => reject(new Error('마이크가 응답하지 않아 듣기를 종료했어요.')),
            33_000
          )
          events.phase('voice')
        }
        if (state === 'limit') {
          disconnect()
          reject(new Error('한 번에 30초 이내로 나눠 말해 주세요.'))
        } else if (state === 'ready') {
          const pcm = detector.finish()
          if (pcm) {
            disconnect()
            resolve(pcm)
          } else {
            detector = new SpeechFrames()
            events.phase('listening')
            waitForVoice()
          }
        }
        previous = state
      }
      events.phase('listening')
      listening = true
      events.listening(true)
      waitForVoice()
    })
  } finally {
    signal.removeEventListener('abort', releaseAll)
    releaseAll()
  }
}

export async function hear(
  deviceId: string | undefined,
  signal: AbortSignal,
  events: Callbacks
): Promise<string> {
  const id = crypto.randomUUID()
  const cancel = () => {
    void window.aibo.invoke('hearing:cancel', { id }).catch(() => {})
  }
  events.phase('opening')
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  let settled = false
  try {
    await window.aibo.invoke('hearing:start', { id })
    signal.throwIfAborted()
    const pcm = await collect(
      deviceId,
      AbortSignal.any([signal, AbortSignal.timeout(95_000)]),
      events
    )
    signal.throwIfAborted()
    events.phase('decoding')
    const answer = await window.aibo.invoke<string>('hearing:transcribe', { id, pcm })
    settled = true
    signal.throwIfAborted()
    return answer
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!settled) cancel()
  }
}
