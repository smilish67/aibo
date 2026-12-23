import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { fail } from '../contract.ts'
import { cleanEnv, windows } from './host.ts'

const helper = fileURLToPath(new URL('./piper-voice.py', import.meta.url))
const requirements = fileURLToPath(new URL('./piper-win.txt', import.meta.url))
const max = 512 * 1024 * 1024
const maxJSON = 4 * 1024 * 1024
const filename = z.string().regex(/^[^\\/:*?"<>|\0-\x1f]{1,100}\.onnx$/i)
const config = z.object({
  audio: z.object({ sample_rate: z.int().min(8000).max(48000) }),
  num_speakers: z.int().min(1).max(4096),
  phoneme_type: z.enum(['espeak', 'text']).default('espeak'),
  espeak: z.object({ voice: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/) }),
  phoneme_id_map: z.record(z.string(), z.array(z.int().nonnegative())),
  speaker_id_map: z.record(z.string(), z.int().nonnegative()).default({})
})
const metadata = z.strictObject({ file: filename, digest: z.string().regex(/^[a-f0-9]{64}$/) })
type Model = { file: string; size: number; language: string; speakers: number }
type Voice = { name: string; dir: string; index: number; language: string }
type Python = { file: string; version: string }
const exists = async (path: string) => !!(await lstat(path).catch(() => null))?.isFile()
const voicesDir = (root: string) => join(root, 'voices', 'piper')

async function tool(): Promise<Python | undefined> {
  if (!windows) return
  for (const version of ['311', '312', '313', '310']) {
    const dir = 'Python' + version
    for (const base of [
      join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Python'),
      process.env.ProgramFiles ?? '',
      'C:\\'
    ]) {
      const file = join(base, dir, 'python.exe')
      if (isAbsolute(file) && (await exists(file))) return { file, version }
    }
  }
}
const engine = (root: string, python: Python) =>
  join(root, 'voice-runtime', 'piper-1.9.2-' + python.version)
const installation = new Map<string, Promise<void>>()
const job = (python: Python, args: string[], signal: AbortSignal, text = '', limit = 0) =>
  new Promise<Buffer>((accept, reject) => {
    signal.throwIfAborted()
    const env = cleanEnv()
    delete env.PYTHONPATH
    delete env.PYTHONHOME
    const child = spawn(python.file, ['-I', '-B', ...args], {
      cwd: dirname(python.file),
      signal,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
    let total = 0
    const chunks: Buffer[] = []
    child.once('error', reject)
    child.stdin.on('error', () => {})
    child.stdout.on('data', (chunk: Buffer) => {
      if (!limit) return
      total += chunk.length
      if (total > limit) child.kill()
      else chunks.push(chunk)
    })
    child.once('close', (code) => {
      if (code !== 0 || total > limit || (limit && (!total || total % 2)))
        return reject(Error('piper_unavailable'))
      accept(Buffer.concat(chunks))
    })
    child.stdin.end(text)
  })

async function setup(root: string, signal: AbortSignal) {
  const python = await tool()
  if (!python) fail(422, 'python_unavailable')
  const dest = engine(root, python)
  if (await exists(join(dest, 'ready'))) return
  await mkdir(dirname(dest), { recursive: true })
  const stage = await mkdtemp(join(dirname(dest), 'install-'))
  try {
    const abort = AbortSignal.any([signal, AbortSignal.timeout(360000)])
    // No source builds, project modules, editable installs or implicit transitive dependencies.
    await job(
      python,
      [
        '-m',
        'pip',
        '--isolated',
        '--disable-pip-version-check',
        '--no-input',
        'install',
        '--index-url',
        'https://pypi.org/simple',
        '--no-cache-dir',
        '--require-hashes',
        '--only-binary=:all:',
        '--no-compile',
        '--no-deps',
        '-r',
        requirements,
        '--target',
        stage
      ],
      abort
    )
    await job(python, ['-S', helper, stage], abort)
    await writeFile(join(stage, 'ready'), '1.9.2')
    await rename(stage, dest)
  } catch {
    fail(503, 'piper_install_failed')
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 2 }).catch(() => {})
  }
}
export function installEngine(root: string, signal: AbortSignal) {
  let active = installation.get(root)
  if (!active) {
    active = setup(root, signal).finally(() => installation.delete(root))
    installation.set(root, active)
  }
  return active
}
async function regular(path: string, size: number) {
  const s = await lstat(path)
  if (!s.isFile() || s.size < 1 || s.size > size) throw Error('invalid_file')
  return s.size
}
async function inspect(path: string) {
  const size = await regular(path, max)
  await regular(path + '.json', maxJSON)
  const parsed = config.parse(
    JSON.parse((await readFile(path + '.json', 'utf8')).replace(/^\uFEFF/, ''))
  )
  const model: Model = {
    file: basename(path),
    size,
    language: parsed.espeak.voice,
    speakers: parsed.num_speakers
  }
  return { model, parsed }
}
export async function scanPiper(directory: string) {
  const found: Model[] = []
  let skipped = 0
  for (const entry of (await readdir(directory, { withFileTypes: true })).slice(0, 2048)) {
    if (extname(entry.name).toLowerCase() !== '.onnx') continue
    if (found.length >= 100 || !entry.isFile() || !filename.safeParse(entry.name).success) {
      skipped++
      continue
    }
    const info = await inspect(join(directory, entry.name)).catch(() => null)
    if (info) found.push(info.model)
    else skipped++
  }
  return { found, skipped }
}
export async function importPiper(root: string, directory: string, name: string, signal: AbortSignal) {
  const python = await tool()
  if (!python || !(await exists(join(engine(root, python), 'ready')))) fail(409, 'piper_missing')
  const source = join(directory, filename.parse(name))
  await inspect(source).catch(() => fail(422, 'piper_invalid'))
  const parent = voicesDir(root)
  await mkdir(parent, { recursive: true })
  const stage = await mkdtemp(join(parent, '.import-'))
  try {
    const path = join(stage, 'voice.onnx')
    await copyFile(source, path)
    await copyFile(source + '.json', path + '.json')
    await inspect(path)
    const sha = createHash('sha256')
    for await (const chunk of createReadStream(path)) sha.update(chunk)
    const digest = sha.update(await readFile(path + '.json')).digest('hex')
    const dest = join(parent, digest)
    if (await exists(join(dest, 'manifest.json'))) return { installed: false }
    await job(
      python,
      ['-S', helper, engine(root, python), stage],
      AbortSignal.any([signal, AbortSignal.timeout(60000)])
    )
    await writeFile(join(stage, 'manifest.json'), JSON.stringify({ file: name, digest }))
    await rename(stage, dest)
    return { installed: true }
  } catch {
    fail(422, 'piper_invalid')
  } finally {
    await rm(stage, { recursive: true, force: true, maxRetries: 2 }).catch(() => {})
  }
}
async function inventory(root: string) {
  const input: Voice[] = []
  const installed: (Model & { id: string })[] = []
  const parent = voicesDir(root)
  const entries = await readdir(parent, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^[0-9a-f]{64}$/.test(entry.name)) continue
    const dir = join(parent, entry.name)
    try {
      const meta = join(dir, 'manifest.json')
      await regular(meta, 512)
      const { file, digest } = metadata.parse(JSON.parse(await readFile(meta, 'utf8')))
      if (digest !== entry.name) continue
      const { model, parsed } = await inspect(join(dir, 'voice.onnx'))
      const id = digest.slice(0, 8)
      installed.push({ ...model, file, id })
      const names = new Map(Object.entries(parsed.speaker_id_map).map(([key, value]) => [value, key]))
      for (let i = 0; i < model.speakers; i++) {
        const speaker =
          model.speakers > 1
            ? ' · ' +
              (names
                .get(i)
                ?.replace(/[\x00-\x1f]/g, '')
                .slice(0, 36) || i + 1) +
              ' (' +
              (i + 1) +
              ')'
            : ''
        input.push({
          dir,
          index: i,
          language: model.language,
          name: 'Piper · ' + file.slice(0, -5) + speaker + ' · ' + id
        })
      }
    } catch {
      /* A partial or invalid install is never offered for synthesis. */
    }
  }
  return { installed, input }
}
export async function piperStatus(root: string) {
  const python = await tool()
  const ready = !!python && (await exists(join(engine(root, python), 'ready')))
  const { installed, input } = await inventory(root)
  return {
    ready,
    installing: installation.has(root),
    python: python ? '3.' + python.version.slice(1) : null,
    installed,
    voices: ready ? input.map((v) => v.name) : []
  }
}
/** What can speak this moment. */
export async function piperVoices(root: string) {
  const python = await tool()
  return python && (await exists(join(engine(root, python), 'ready')))
    ? (await inventory(root)).input
    : []
}
export async function piperSpeak(
  root: string,
  voiceId: string,
  request: { text: string; speed: number; pitch: number },
  signal: AbortSignal
) {
  const python = await tool()
  const selected = (await inventory(root)).input.find((v) => v.name === voiceId)
  if (!python || !selected || !(await exists(join(engine(root, python), 'ready'))))
    fail(422, 'piper_missing')
  return job(
    python,
    ['-S', helper, engine(root, python), selected.dir, 'speak'],
    AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    JSON.stringify({ ...request, speaker: selected.index }),
    5292000
  ).catch(() => fail(503, 'voice_unavailable'))
}
