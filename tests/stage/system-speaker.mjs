import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { pcmVoiceResponse } from '../../apps/core/src/characters/system-voice.ts'

// WSL only. The executable and program are fixed. No SSML, shell interpolation,
// audio device or temporary WAV. Empty stdin probes the voice before any turn.
const directory = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0'
const command = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Speech
$s = [System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
  $ko = $s.GetInstalledVoices() | Where-Object {
    $_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'ko-KR'
  } | Select-Object -First 1
  if (!$ko) { exit 2 }
  $s.SelectVoice($ko.VoiceInfo.Name)
  if ($s.Voice.Culture.Name -ne 'ko-KR') { exit 2 }
  $reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
  $text = $reader.ReadToEnd()
  if ($text.Length) {
    $pcm = [IO.MemoryStream]::new([byte[]]::new(22050 * 2 * 120))
    $pcm.SetLength(0)
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(22050, 16, 1)
    $s.SetOutputToAudioStream($pcm, $format)
    $s.Speak($text)
    $s.SetOutputToNull()
    $pcm.WriteTo([Console]::OpenStandardOutput())
  }
} finally {
  $s.Dispose()
  if ($pcm) { $pcm.Dispose() }
}
`

async function render(text) {
  const task = promisify(execFile)(
    directory + '/powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    {
      cwd: directory,
      env: { WSL_INTEROP: process.env.WSL_INTEROP },
      windowsHide: true,
      shell: false,
      encoding: 'buffer',
      maxBuffer: 22050 * 2 * 120,
      timeout: 20000,
      killSignal: 'SIGKILL'
    }
  )
  task.child.stdin.on('error', () => task.child.kill())
  task.child.stdin.end(text, 'utf8')
  return task.then(
    ({ stdout }) => stdout,
    () => {
      throw Error('WSL Korean System.Speech unavailable')
    }
  )
}

export async function installSpeaker(server, voiceId) {
  await render('')
  server.get('/health', async () => ({ ready: true, tts: { ready: true }, voices: [voiceId] }))
  server.post('/speak', async ({ body }, reply) => {
    if (body?.voice?.voiceId !== voiceId || typeof body.text !== 'string' || body.text.length > 2048)
      return reply.code(403).send()
    const response = pcmVoiceResponse(await render(body.text), body)
    return reply.type('application/x-ndjson').send(response.body)
  })
}
