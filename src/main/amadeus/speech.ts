import type { HearingLanguage } from '../../shared/hearing'
import { parseLocation, type AmadeusLocation } from './location'
import {
  disconnected,
  interrupted,
  SpeechFault,
  startSpeech,
  VoicePipe,
  type StartSpeech
} from './pipe'

export const amadeusVoices = [
  { name: 'Amadeus · 일본어', lang: 'ja-JP', engine: 'amadeus' },
  { name: 'Amadeus · 영어', lang: 'en-US', engine: 'amadeus' }
] as const

const hash = /^[a-f0-9]{64}$/
const modules = [
  'voice.py',
  'voice_asr.py',
  'voice_speaker.py',
  'secretary/__init__.py',
  'secretary/tools.py',
  '.venv/pyvenv.cfg'
]
const failure = '아마데우스 음성 결과를 확인하지 못했어요.'
const wrongLanguage =
  '선택한 목소리와 문장의 언어가 달라 읽기를 건너뛰었어요. 한국어는 기기 목소리를 선택해 주세요.'

function checked(location: AmadeusLocation | null) {
  if (
    !location ||
    parseLocation(location).linuxPath !== location.linuxPath ||
    !hash.test(location.fingerprint) ||
    !hash.test(location.interpreterHash ?? '') ||
    !modules.every((key) => hash.test(location.moduleHashes?.[key] ?? ''))
  ) {
    throw new SpeechFault(disconnected)
  }
  return location
}

function decodeSpeech(value: unknown) {
  if (typeof value !== 'string' || value.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new SpeechFault(failure)
  }
  const bytes = Buffer.from(value, 'base64')
  const rate = bytes.length > 44 ? bytes.readUInt32LE(24) : 0
  if (
    bytes.length <= 44 ||
    bytes.length > 8 * 1024 * 1024 ||
    bytes.length % 2 ||
    bytes.toString('ascii', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
    bytes.readUInt32LE(16) !== 16 ||
    bytes.readUInt16LE(20) !== 1 ||
    bytes.readUInt16LE(22) !== 1 ||
    rate < 8000 ||
    rate > 96000 ||
    bytes.readUInt32LE(28) !== 2 * rate ||
    bytes.readUInt16LE(32) !== 2 ||
    bytes.readUInt16LE(34) !== 16 ||
    bytes.toString('ascii', 36, 40) !== 'data' ||
    bytes.readUInt32LE(40) !== bytes.length - 44
  ) {
    throw new SpeechFault(failure)
  }
  return new Uint8Array(bytes)
}

/**
 * The caller owns consent and must check the current installation against its saved fingerprint.
 * No renderer value may select a distribution, path or executable.
 */
export class AmadeusSpeech {
  private worker?: { pipe: VoicePipe; fingerprint: string }
  private lifecycle = new AbortController()
  private closed = false
  private request?: symbol

  constructor(
    private readonly authorized: () => Promise<AmadeusLocation | null>,
    private readonly launch: StartSpeech = startSpeech
  ) {}

  private async location(signal: AbortSignal) {
    if (this.closed || signal.aborted) throw new SpeechFault(interrupted)
    let aborted!: () => void
    try {
      const interrupt = new Promise<never>((_, reject) => {
        aborted = () => reject(new SpeechFault(interrupted))
        signal.addEventListener('abort', aborted, { once: true })
      })
      const location = checked(await Promise.race([this.authorized(), interrupt]))
      if (signal.aborted || this.closed) throw new SpeechFault(interrupted)
      if (this.worker && this.worker.fingerprint !== location.fingerprint) {
        this.worker.pipe.stop(disconnected)
      }
      return location
    } catch {
      if (signal.aborted || this.closed) throw new SpeechFault(interrupted)
      this.worker?.pipe.stop(disconnected)
      throw new SpeechFault(disconnected)
    } finally {
      signal.removeEventListener('abort', aborted)
    }
  }

  async available() {
    try {
      await this.location(AbortSignal.any([this.lifecycle.signal, AbortSignal.timeout(20_000)]))
      return true
    } catch {
      return false
    }
  }

  private async run<T>(
    input: Record<string, unknown>,
    signal: AbortSignal,
    read: (frame: Record<string, unknown>) => T
  ) {
    if (this.request) throw new SpeechFault('다른 음성 처리가 끝난 뒤 다시 시도해 주세요.')
    const request = (this.request = Symbol())
    const stop = AbortSignal.any([signal, this.lifecycle.signal])
    const free = () => {
      if (this.request === request) this.request = undefined
    }
    stop.addEventListener('abort', free, { once: true })
    let pipe: VoicePipe | undefined
    try {
      const location = await this.location(stop)
      if (stop.aborted) throw new SpeechFault(interrupted)
      pipe = this.worker?.pipe
      if (!pipe) {
        pipe = new VoicePipe(this.launch(location), () => {
          if (this.worker?.pipe === pipe) this.worker = undefined
        })
        this.worker = { pipe, fingerprint: location.fingerprint }
        // No actual text or audio leaves the host until the loaded code verifies its own bytes.
        const prepared = await pipe.send(
          {
            op: 'prepare',
            hashes: location.moduleHashes,
            interpreter: location.interpreterHash
          },
          stop
        )
        if (prepared.ready !== true) throw new SpeechFault(disconnected)
      }
      const response = await pipe.send(input, stop)
      if (stop.aborted || this.worker?.pipe !== pipe) throw new SpeechFault(interrupted)
      return read(response)
    } catch (error) {
      pipe?.stop()
      if (stop.aborted) throw new SpeechFault(interrupted)
      throw error instanceof SpeechFault ? error : new SpeechFault(failure)
    } finally {
      stop.removeEventListener('abort', free)
      free()
    }
  }

  recognize(audio: Buffer, language: HearingLanguage, signal: AbortSignal) {
    return this.run({ op: 'hear', language, wav: audio.toString('base64') }, signal, (frame) => {
      if (typeof frame.text !== 'string' || frame.text.length > 4096) throw new SpeechFault(failure)
      return frame.text
    })
  }

  synthesize(text: string, voice: string, language: string, signal: AbortSignal) {
    const selected = amadeusVoices.find((v) => v.name === voice && v.lang === language)
    if (!selected || !text.trim() || text.length > 1400) throw new SpeechFault(failure)
    const lang = selected.lang === 'ja-JP' ? 'ja' : 'en'
    const japanese = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(text)
    if (
      /\p{Script=Hangul}/u.test(text) ||
      (lang === 'ja' ? !japanese : japanese || !/[a-z]/i.test(text))
    ) {
      throw new SpeechFault(wrongLanguage)
    }
    return this.run({ op: 'speak', language: lang, text }, signal, (frame) =>
      decodeSpeech(frame.wav)
    )
  }

  release() {
    this.lifecycle.abort()
    this.lifecycle = new AbortController()
    this.worker?.pipe.stop()
    this.request = undefined
  }

  close() {
    this.closed = true
    this.release()
  }
}
