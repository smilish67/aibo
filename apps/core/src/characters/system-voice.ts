import childProcess from 'node:child_process'
import { win32 } from 'node:path'
import { CharacterManifest, Emotion, Id, type VoiceFrame } from '@aibo/protocol'
import { z } from 'zod'
import { language } from '@aibo/words'
import { fail } from '../contract.ts'

const sampleRate = 22050
const frameMs = 40
const maxPcmBytes = sampleRate * 2 * 120
const voiceName = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} ._(),'’-]*$/u)
const voice = z.strictObject({
  name: voiceName,
  culture: z
    .string()
    .max(64)
    .regex(/^[a-zA-Z0-9-]+$/)
})
const voices = z.array(z.unknown()).max(256)
const { speed, pitch } = CharacterManifest.shape.voice.shape
const metadata = z.object({
  sessionId: Id,
  emotion: Emotion,
  text: z
    .string()
    .min(1)
    .max(2048)
    .refine((s) => !!s.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\uD800-\uDFFF\uFFFE\uFFFF]/u.test(s))
})
const speech = z.strictObject({ ...metadata.shape, name: voiceName, speed, pitch })
type Speech = z.infer<typeof speech>

// Only fixed commands go on the command line. Bypass the PowerShell console code page
// in both directions, including when the console is hidden and the locale is Korean.
const setup = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Speech
$synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
$out = [Console]::OpenStandardOutput()
$voices = @($synth.GetInstalledVoices() | ForEach-Object {
  if ($_.Enabled) { @{name=$_.VoiceInfo.Name; culture=$_.VoiceInfo.Culture.Name} }
})
`
const listCommand =
  setup +
  `
try {
  $json = ConvertTo-Json -InputObject $voices -Compress
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $out.Write($bytes, 0, $bytes.Length)
} finally { $synth.Dispose() }
`
const speakCommand =
  setup +
  `
try {
  $reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
  $request = ConvertFrom-Json -InputObject $reader.ReadToEnd()
  $selected = @($voices | Where-Object { [string]::Equals($_.name, $request.name) })
  if ($selected.Count -ne 1) { exit 2 }
  $synth.SelectVoice($request.name)
  if (![string]::Equals($synth.Voice.Name, $request.name)) { exit 2 }

  $bytes = [byte[]]::new(22050 * 2 * 120)
  $audio = [IO.MemoryStream]::new($bytes)
  $audio.SetLength(0)
  $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(22050, 16, 1)
  $synth.SetOutputToAudioStream($audio, $format)
  $text = [Security.SecurityElement]::Escape($request.text)
  $culture = [Security.SecurityElement]::Escape($synth.Voice.Culture.Name)
  $template = '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="{0}"><prosody rate="{1}%" pitch="{2}%">{3}</prosody></speak>'
  $synth.SpeakSsml(($template -f $culture, $request.rate, $request.pitch, $text))
  $synth.SetOutputToNull()
  $out.Write($bytes, 0, $audio.Length)
} finally {
  $synth.Dispose()
  if ($audio) { $audio.Dispose() }
}
`

let active = 0

async function run(command: string, signal: AbortSignal, payload?: string) {
  signal.throwIfAborted()
  const root = process.env.SystemRoot
  if (
    process.platform !== 'win32' ||
    !root ||
    !/^[a-z]:\\[\w -]+(?:\\[\w -]+)*$/i.test(root) ||
    active >= 2
  )
    fail(503, 'voice_unavailable')
  const dir = win32.join(root, 'System32', 'WindowsPowerShell', 'v1.0')
  const args = [
    '-NoLogo',
    '-NoProfile',
    '-NonInteractive',
    '-EncodedCommand',
    Buffer.from(command, 'utf16le').toString('base64')
  ]
  active++
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const child = childProcess.execFile(
        win32.join(dir, 'powershell.exe'),
        args,
        {
          cwd: dir,
          env: { SystemRoot: root, WINDIR: root, PSModulePath: win32.join(dir, 'Modules') },
          windowsHide: true,
          shell: false,
          encoding: 'buffer',
          maxBuffer: payload ? maxPcmBytes : 64 * 1024,
          timeout: payload ? 20000 : 5000,
          killSignal: 'SIGKILL',
          signal
        },
        (error, stdout) => {
          process.off('exit', stop)
          if (error) reject(error)
          else resolve(stdout)
        }
      )
      const stop = () => {
        child.kill('SIGKILL')
      }
      process.once('exit', stop)
      child.stdin!.on('error', stop)
      child.stdin!.end(payload, 'utf8')
    })
  } catch {
    signal.throwIfAborted()
    fail(503, 'voice_unavailable')
  } finally {
    active--
  }
}

export async function systemVoices(
  signal = new AbortController().signal
): Promise<{ name: string; culture: string }[]> {
  signal.throwIfAborted()
  if (process.platform !== 'win32') return []
  const output = await run(listCommand, signal)
  try {
    const rows = voices.parse(JSON.parse(output.toString('utf8')))
    const unique = new Map<string, z.infer<typeof voice> | null>()
    for (const row of rows) {
      const item = voice.safeParse(row)
      if (item.success) {
        const { name } = item.data
        unique.set(name, unique.has(name) ? null : item.data)
      }
    }
    return [...unique.values()].filter((v) => v !== null)
  } catch {
    fail(503, 'voice_unavailable')
  }
}

function wav(pcm: Buffer) {
  const header = Buffer.alloc(44)
  header.write('RIFF')
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm]).toString('base64')
}

/** Raw mono signed 16-bit little-endian PCM at 22050 Hz, without a WAV header. */
export function pcmVoiceResponse(pcm: Buffer, input: z.infer<typeof metadata>): Response {
  const parsed = metadata.safeParse(input)
  if (!parsed.success) fail(400, 'invalid_voice_input')
  const { sessionId, emotion, text } = parsed.data
  if (!Buffer.isBuffer(pcm) || !pcm.length || pcm.length % 2 || pcm.length > maxPcmBytes)
    fail(503, 'voice_unavailable')
  const hop = ((sampleRate * frameMs) / 1000) * 2
  const count = Math.ceil(pcm.length / hop)
  const caption = Array.from(new Intl.Segmenter(language()).segment(text), (s) => s.segment)
  let cursor = 0
  const lines = [
    JSON.stringify({ type: 'voice:audio', sessionId, seq: 0, format: 'wav', data: wav(pcm) })
  ]
  for (let seq = 0; seq < count; seq++) {
    const start = seq * hop
    const end = Math.min(pcm.length, start + hop)
    let energy = 0
    for (let i = start; i < end; i += 2) energy += (pcm.readInt16LE(i) / 32768) ** 2
    const raw = Math.sqrt(energy / ((end - start) / 2))
    // Match the worker's silence floor and gain for the portrait's mouth parameter.
    const rms = raw < 0.008 ? 0 : Math.min(1, Math.round(raw * 32000) / 10000)
    const next = Math.round(((seq + 1) * caption.length) / count)
    const frame: VoiceFrame = {
      type: 'voice:frame',
      sessionId,
      seq,
      tsMs: seq * frameMs,
      rms,
      viseme: rms ? 'AA' : 'SIL',
      emotion,
      captionDelta: caption.slice(cursor, next).join('')
    }
    lines.push(JSON.stringify(frame))
    cursor = next
  }
  return new Response(lines.join('\n') + '\n', {
    headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' }
  })
}

export async function systemSpeak(input: Speech, signal: AbortSignal): Promise<Response> {
  signal.throwIfAborted()
  const parsed = speech.safeParse(input)
  if (!parsed.success) fail(400, 'invalid_system_voice')
  const { name, text, speed, pitch } = parsed.data
  const delta = Math.round((2 ** (pitch / 12) - 1) * 100)
  const pcm = await run(
    speakCommand,
    signal,
    JSON.stringify({
      name,
      text,
      rate: Math.round(speed * 100),
      pitch: (delta >= 0 ? '+' : '') + delta
    })
  )
  signal.throwIfAborted()
  return pcmVoiceResponse(pcm, parsed.data)
}
