import path from 'node:path'
import { spawn } from 'node:child_process'
import { z } from 'zod'
import { amadeusVoices, type AmadeusSpeech } from './amadeus/speech'

export const windowsVoice = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$inputData = [Console]::In.ReadToEnd() | ConvertFrom-Json
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$voices = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices
if ($inputData.op -eq 'list') {
  $items = @($voices | ForEach-Object { @{ name = $_.DisplayName; lang = $_.Language } })
  ConvertTo-Json -InputObject $items -Compress
  exit
}
$synth = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
try {
  $which = $voices | Where-Object { $_.DisplayName -eq $inputData.voice } | Select-Object -First 1
  if ($null -eq $which) { $which = $voices | Where-Object { $_.Language -eq $inputData.language } | Select-Object -First 1 }
  if ($null -eq $which) { throw 'voice' }
  $synth.Voice = $which
  $synth.Options.SpeakingRate = [double]$inputData.rate
  $synth.Options.AudioPitch = [double]$inputData.pitch
  $taskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' } | Select-Object -First 1
  $async = $synth.SynthesizeTextToStreamAsync([string]$inputData.text)
  $type = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
  $task = $taskMethod.MakeGenericMethod($type).Invoke($null,@($async))
  if (!$task.Wait(25000)) { throw 'timeout' }
  $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result)
  try { $stream.CopyTo([Console]::OpenStandardOutput()) } finally { $stream.Dispose() }
} finally { $synth.Dispose() }
`
const voiceRequest = z.object({
  text: z.string().min(1).max(1400),
  language: z.string().max(32),
  voice: z.string().max(256),
  rate: z.number().min(0.5).max(1.7),
  pitch: z.number().min(0.5).max(1.6),
  engine: z.enum(['system', 'local', 'amadeus']).optional()
})
const cap = 18 * 1024 * 1024
export class VoiceHost {
  private active = new Map<string, AbortController>()
  constructor(private readonly speech?: AmadeusSpeech) {}
  close() {
    for (const c of this.active.values()) c.abort()
    this.active.clear()
    this.speech?.release()
  }
  async invoke(op: string, data: unknown) {
    if (op === 'voice:stop') {
      this.active.get('speech')?.abort()
      return
    }
    const list = op === 'voice:list'
    if (!list && op !== 'voice:read') throw Error('지원하지 않는 음성 기능이에요.')
    const request = list ? undefined : voiceRequest.parse(data)
    const key = list ? 'voices' : 'speech'
    this.active.get(key)?.abort()
    const c = new AbortController()
    this.active.set(key, c)
    const timeout = setTimeout(() => c.abort(), request?.engine === 'amadeus' ? 130000 : 32000)
    try {
      if (!request) {
        const [available, result] = await Promise.all([
          this.speech?.available(),
          process.platform === 'win32' ? this.run({ op: 'list' }, c.signal).catch(() => null) : null
        ])
        if (c.signal.aborted) return []
        const voices = available ? [...amadeusVoices] : []
        if (!result) return voices
        try {
          const local = z.array(z.object({ name: z.string(), lang: z.string() })).parse(
            JSON.parse(
              result
                .toString('utf8')
                .trim()
                .replace(/^\ufeff/, '')
            )
          )
          return [...local, ...voices]
        } catch {
          return voices
        }
      }
      if (request.engine === 'amadeus') {
        if (!this.speech) throw Error('아마데우스 음성을 먼저 연결해 주세요.')
        return await this.speech.synthesize(request.text, request.voice, request.language, c.signal)
      }
      const result = await this.run({ op: 'read', ...request }, c.signal)
      if (result.toString('ascii', 0, 4) !== 'RIFF' || result.length < 45)
        throw Error('빈 음성을 받았어요.')
      return new Uint8Array(result)
    } finally {
      clearTimeout(timeout)
      if (this.active.get(key) === c) this.active.delete(key)
    }
  }
  private run(payload: unknown, signal: AbortSignal) {
    if (process.platform !== 'win32') throw Error('Windows 음성은 Windows에서 사용할 수 있어요.')
    const binary = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    )
    return new Promise<Buffer>((resolve, reject) => {
      const args = [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(windowsVoice, 'utf16le').toString('base64')
      ]
      const p = spawn(binary, args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        signal
      })
      const chunks: Buffer[] = []
      let n = 0
      const fail = () =>
        reject(Error('선택한 Windows 음성을 읽을 수 없어요. 언어 팩과 목소리를 확인해 주세요.'))
      p.on('error', fail)
      p.stdin.on('error', fail)
      p.stdout.on('data', (b: Buffer) => {
        if ((n += b.length) > cap) {
          p.kill()
          fail()
        } else chunks.push(b)
      })
      p.on('close', (code) => {
        if (code === 0 && n > 0) resolve(Buffer.concat(chunks))
        else fail()
      })
      p.stdin.end(JSON.stringify(payload), 'utf8')
    })
  }
}
