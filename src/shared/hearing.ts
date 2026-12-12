export const AUDIO_RATE = 16_000
export const FRAME_SIZE = 320
export const MAX_SECONDS = 30
export const DEFAULT_ASR_SERVER = 'http://127.0.0.1:8080/inference'
export const HEARING_LANGUAGES = {
  ko: '한국어',
  en: '영어',
  ja: '일본어',
  auto: '자동 감지'
} as const
export type HearingLanguage = keyof typeof HEARING_LANGUAGES
export type Kit = 'base' | 'small'
export const WHISPER_ZIP = 'whisper-bin-x64.zip'
export const modelName = (kit: Kit) => 'ggml-' + kit + '-q5_1.bin'
export type HearingMode = 'off' | 'cli' | 'server' | 'amadeus'

export interface Installation {
  cache?: boolean
  kit: Kit
  phase: 'engine' | 'model' | 'verify'
  received: number
  total: number
}

export interface HearingStatus {
  mode: HearingMode
  language: HearingLanguage
  program?: string
  model?: string
  endpoint?: string
  kit?: Kit
  windowsInstaller: boolean
  amadeus?: boolean
  warning?: string
  progress?: Installation
}

export interface HearingFile {
  name: string
  ticket: string
}

export type HearingSettingsInput =
  | { mode: 'off' }
  | { mode: 'amadeus'; language: HearingLanguage; approved: true }
  | { mode: 'server'; endpoint: string; model: string; language: HearingLanguage; approved: true }
  | { mode: 'cli'; program?: string; model?: string; language: HearingLanguage; approved: true }

export type ListeningState = 'quiet' | 'voice' | 'ready' | 'limit'

/** Input is 20 ms per frame. Keep half a second of audio leading up to a confirmed onset. */
export class SpeechFrames {
  private previous = 0
  private high = 0
  private floor = 0.0016
  private readonly recent: number[] = []
  private readonly frames: Float32Array[] = []
  private speaking = false
  private voiced = 0
  private quiet = 0
  private readonly levels: number[] = []
  private state: ListeningState = 'quiet'

  push(frame: Float32Array): ListeningState {
    if (this.state === 'ready' || this.state === 'limit') return this.state
    if (frame.length !== FRAME_SIZE) throw new RangeError('Unexpected microphone frame size')
    let sum = 0,
      changes = 0
    for (const sample of frame) {
      const x = Number.isFinite(sample) ? sample : 0
      // Remove DC and low-frequency bumps before measuring level.
      const value = x - this.previous + 0.97 * this.high
      if (this.high < 0 !== value < 0) changes++
      this.previous = x
      this.high = value
      sum += value * value
    }
    const rms = Math.sqrt(sum / frame.length)
    const noise = changes / frame.length > 0.43
    const threshold = Math.max(0.004, this.floor * 2.55)
    const detected = !noise && rms > threshold
    this.frames.push(frame)
    if (!this.speaking) {
      if (this.frames.length > 25) this.frames.shift()
      this.recent.push(detected ? rms : 0)
      if (this.recent.length > 8) this.recent.shift()
      if (!detected) this.floor = 0.96 * this.floor + 0.04 * Math.min(rms, 0.012)
      const voiced = this.recent.filter((n) => n > 0)
      // Both duration and mean energy are required. One loud click cannot trigger a prompt.
      if (voiced.length < 6 || voiced.reduce((a, b) => a + b, 0) / 8 < threshold) return 'quiet'
      this.speaking = true
      this.voiced = voiced.length
      this.levels.push(...voiced)
      return (this.state = 'voice')
    }
    if (rms >= threshold * 0.68 && !noise) {
      this.quiet = 0
      this.voiced++
      this.levels.push(rms)
    } else this.quiet++
    if (this.quiet >= 40) return (this.state = 'ready')
    if (this.frames.length >= (MAX_SECONDS * AUDIO_RATE) / FRAME_SIZE) return (this.state = 'limit')
    return 'voice'
  }

  finish(): Uint8Array | null {
    // Reject near-constant tones and very short impulses before invoking a recognizer.
    if (!this.speaking || this.voiced < 11 || this.state === 'limit') return null
    // Ignore the loud onset and filter tail of a steady tone when measuring variability.
    const levels = this.levels.toSorted((a, b) => a - b)
    if (levels[Math.floor(0.85 * levels.length)] < 1.3 * levels[Math.floor(0.15 * levels.length)])
      return null
    const count = this.frames.length - Math.max(0, this.quiet - 15)
    const out = new Uint8Array(count * FRAME_SIZE * 2)
    const pcm = new DataView(out.buffer)
    for (let i = 0; i < count; i++) {
      for (let j = 0; j < FRAME_SIZE; j++) {
        const value = Math.min(1, Math.max(-1, this.frames[i][j] || 0))
        pcm.setInt16(
          (i * FRAME_SIZE + j) * 2,
          Math.round(value * (value < 0 ? 32768 : 32767)),
          true
        )
      }
    }
    return out
  }
}
