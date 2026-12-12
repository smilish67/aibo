import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { win32 } from 'node:path'
import { z } from 'zod'
import type { ComputerActionVerification } from '../../../shared/computer/computer-use-runtime-types'
import { SURFACE_LIMITS, type SurfaceView, type WindowChoice } from '../../../shared/surfaces'
import { DesktopScriptRequestQueue } from '../../computer/desktop-script/runtime-host/desktop-script-request-queue'
import { changed, denied, ensureActive, isPrivate, isRestricted, SurfaceError } from '../safety'
import { WINDOWS_PROGRAM } from './program'

const targetSchema = z.object({
  process: z.number().int().positive(),
  born: z.string().regex(/^\d{1,24}$/),
  handle: z.string().regex(/^-?\d{1,20}$/),
  app: z.enum(['notepad', 'calculator']),
  title: z.string().min(1).max(180)
})

const captureSchema = z.object({
  stamp: z.string().min(8).max(100),
  title: z.string().min(1).max(180),
  text: z.string().max(SURFACE_LIMITS.document),
  uncertain: z.boolean(),
  items: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        text: z.string().max(120),
        runtime: z
          .string()
          .regex(/^-?\d+(?:\.-?\d+)*$/)
          .max(240),
        writable: z.boolean()
      })
    )
    .max(30)
})

export type WindowTarget = z.infer<typeof targetSchema>
type Candidate = { choice: WindowChoice; target?: WindowTarget }
type Operation =
  | { op: 'list' }
  | { op: 'read'; target: WindowTarget }
  | { op: 'apply'; target: WindowTarget; stamp: string; key: string; value: string }
export type WindowTransport = (request: Operation, signal: AbortSignal) => Promise<unknown>
export interface WindowPage {
  view: SurfaceView
  target: WindowTarget
  stamp: string
  controls: Map<string, { id: string; runtime: string }>
}

const names = { notepad: '메모장', calculator: '계산기' }
const calcKey =
  /^(?:num\d|decimalSeparator|plus|minus|multiply|divide|equal|clear|clearEntry|backSpace|negate|percent)Button$/
const forbiddenFile =
  /\.(?:exe|cmd|bat|com|reg|ahk|vbs|hta|lnk|powershell|ps[1dm]+|sh|zsh|bash|pyw?|js|ts|jsx|tsx|css|html?|xml|json|ini|conf|yaml|toml|php|pl|sql|java|cs|cpp|rb|go|rs|env|key|pem|log)\b/i
const privateDocument =
  /(?:https?:|[A-Z]:[\\/]|\\\\|@|-----BEGIN|^#!|<script|\b(?:cmd\.exe|powershell|pwsh|sudo)\b)/im
const windowsRoot = process.env.SystemRoot ?? ''
const supported = process.platform === 'win32' && /^[a-z]:\\windows$/i.test(windowsRoot)

function unavailable(): never {
  throw new SurfaceError(
    '창을 읽을 수 없습니다. 지원 앱을 일반 권한으로 열고 창과 문서 상태를 확인해 주세요.'
  )
}

export function checkDocument(value: string): string {
  const normalized = value.replace(/\r\n?/g, '\n')
  if (
    !normalized.trim() ||
    normalized.replaceAll('\n', '\r\n').length > SURFACE_LIMITS.document ||
    isPrivate(normalized) ||
    privateDocument.test(normalized)
  )
    denied()
  return normalized
}

function validateTitle(title: string) {
  return (
    !isRestricted(title) &&
    !forbiddenFile.test(title) &&
    !privateDocument.test(title) &&
    !/[\r\n\t]/.test(title)
  )
}

// The script is bundled and static. Request data only ever goes to stdin.
// No elevated launch, shell interpolation, clipboard, keyboard or process launch API.
const windowsTransport: WindowTransport = (request, signal) => {
  if (!supported) unavailable()
  ensureActive(signal)
  const system = win32.join(windowsRoot, 'System32')
  const home = win32.join(system, 'WindowsPowerShell', 'v1.0')
  const env: NodeJS.ProcessEnv = {
    SystemRoot: windowsRoot,
    windir: windowsRoot,
    PATH: [system, windowsRoot, home].join(';'),
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    SystemDrive: process.env.SystemDrive,
    ProgramFiles: process.env.ProgramFiles,
    PROGRAMDATA: process.env.PROGRAMDATA
  }
  return new Promise((resolve, reject) => {
    const child = execFile(
      win32.join(home, 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', WINDOWS_PROGRAM],
      {
        cwd: system,
        env,
        signal,
        timeout: 12_000,
        windowsHide: true,
        encoding: 'utf8',
        maxBuffer: 128 * 1024
      },
      (error, text) => {
        if (error) {
          reject(error)
          return
        }
        try {
          resolve(JSON.parse(text))
        } catch (failure) {
          reject(failure)
        }
      }
    )
    child.stdin?.on('error', () => {})
    child.stdin?.end(JSON.stringify(request), 'utf8')
  })
}

function capture(target: WindowTarget, raw: unknown): WindowPage {
  const parsed = captureSchema.safeParse(raw)
  if (!parsed.success) unavailable()
  const { stamp, title, text, items } = parsed.data
  if (!validateTitle(title) || title.replace(/^\*+/, '') !== target.title.replace(/^\*+/, ''))
    changed()
  if (isPrivate(text) || privateDocument.test(text)) denied()
  const controls: WindowPage['controls'] = new Map()
  const view: SurfaceView = {
    version: randomUUID(),
    kind: 'window',
    title,
    text,
    source: names[target.app],
    controls: [],
    partial: false,
    capturedAt: Date.now()
  }
  if (target.app === 'notepad' && (items.length !== 1 || items[0].id !== 'document')) unavailable()
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.id)) unavailable()
    seen.add(item.id)
    const edit = item.id === 'document'
    if (edit !== (target.app === 'notepad') || (!edit && !calcKey.test(item.id))) unavailable()
    if (!item.writable || !item.text || isPrivate(item.text)) continue
    const key = randomUUID()
    controls.set(key, { id: item.id, runtime: item.runtime })
    view.controls.push({
      key,
      action: edit ? 'replace' : 'click',
      label: edit ? '본문 전체 바꾸기' : item.text
    })
  }
  return { view, target: { ...target, title }, stamp, controls }
}

export interface WindowResult {
  page?: WindowPage
  verification: ComputerActionVerification
}

export class Desktop {
  private queue = new DesktopScriptRequestQueue(4_000, () => {})
  constructor(
    private exchange: WindowTransport = windowsTransport,
    readonly available = supported
  ) {}

  private async send(request: Operation, signal: AbortSignal) {
    if (!this.available)
      throw new SurfaceError('현재는 Windows 데스크톱 앱에서만 사용할 수 있습니다.')
    try {
      const result = await this.queue.enqueue(async () => {
        ensureActive(signal)
        return this.exchange(request, signal)
      })
      ensureActive(signal)
      return result
    } catch {
      ensureActive(signal)
      return unavailable()
    }
  }

  async list(signal: AbortSignal): Promise<Map<string, Candidate>> {
    const output = await this.send({ op: 'list' }, signal)
    const parsed = z.object({ windows: z.array(targetSchema).max(25) }).safeParse(output)
    if (!parsed.success) unavailable()
    if (parsed.data.windows.length > 24)
      throw new SurfaceError('지원 창이 너무 많습니다. 사용할 창만 남겨 두고 다시 찾아 주세요.')
    const choices = new Map<string, Candidate>()
    const titles = new Map<string, string>()
    for (const target of parsed.data.windows) {
      if (!validateTitle(target.title)) continue
      // Match what the user can distinguish, ignoring Notepad's unsaved "*" mark.
      const title = target.title
        .normalize('NFKC')
        .trim()
        .replace(/^\*+\s*/, '')
        .replace(/\s+/g, ' ')
        .toLowerCase()
      const key = target.app + ':' + title
      const repeated = titles.get(key)
      if (repeated) {
        const { choice } = choices.get(repeated)!
        choices.set(repeated, { choice: { ...choice, ambiguous: true } })
        continue
      }
      const id = randomUUID()
      titles.set(key, id)
      choices.set(id, { choice: { id, app: names[target.app], title: target.title }, target })
    }
    return choices
  }

  async read(target: WindowTarget, signal: AbortSignal): Promise<WindowPage> {
    return capture(target, await this.send({ op: 'read', target }, signal))
  }

  async apply(
    page: WindowPage,
    key: string,
    value: string,
    signal: AbortSignal
  ): Promise<WindowResult> {
    const control = page.controls.get(key)
    if (!control) changed()
    const edit = control.id === 'document'
    const payload = edit ? checkDocument(value) : ''
    if (edit && payload === page.view.text) throw new SurfaceError('현재 본문과 같은 내용입니다.')
    // The helper compares the complete stamp again at the point of invocation.
    // It never retries an Invoke/SetValue that might already have been delivered.
    try {
      const output = await this.send(
        {
          op: 'apply',
          stamp: page.stamp,
          target: page.target,
          key: control.id,
          value: payload
        },
        signal
      )
      const after = capture(page.target, output)
      if (
        captureSchema.parse(output).uncertain ||
        !Array.from(after.controls.values()).some(
          (item) => item.id === control.id && item.runtime === control.runtime
        )
      ) {
        return { verification: { state: 'unverified', reason: 'window_changed' } }
      }
      if (edit) {
        return {
          page: after,
          verification:
            after.view.text === payload
              ? { state: 'verified', property: 'elementText' }
              : { state: 'unverified', reason: 'value_mismatch' }
        }
      }
      return {
        page: after,
        verification: { state: 'unverified', reason: 'accessibility_action_unasserted' }
      }
    } catch {
      ensureActive(signal)
      return { verification: { state: 'unverified', reason: 'provider_unavailable' } }
    }
  }
}
