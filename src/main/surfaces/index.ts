import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import {
  SURFACE_LIMITS,
  type SurfacePreview,
  type SurfaceReceipt,
  type SurfaceSession,
  type SurfaceView
} from '../../shared/surfaces'
import { changed, ensureActive, record, string, SurfaceError } from './safety'
import { publicGet, searchAddress, webAddress } from './web/origin'
import { redirectPage, type WebPage } from './web/reader'
import { readIsolatedPage } from './web/isolation'
import { checkDocument, Desktop, type WindowPage, type WindowTarget } from './windows/desktop'

interface Drivers {
  desktop: Desktop
  get: typeof publicGet
  read: typeof readIsolatedPage
  now: () => number
}

type Intent =
  | { kind: 'web'; address: string }
  | { kind: 'window'; target: WindowTarget }
  | { kind: 'change'; page: WindowPage; key: string; value: string }

type Plan = { preview: SurfacePreview; intent: Intent; version?: string }

type Active = {
  id: string
  cancel: AbortController
  choices: Awaited<ReturnType<Desktop['list']>>
  page?: WindowPage | WebPage
  previous: WebPage[]
  plan?: Plan
  busy: boolean
  cleanup: () => void
}

function result(view: SurfaceView | null, verified: boolean, notice: string): SurfaceReceipt {
  return { view, verified, notice }
}

function approve(
  active: Active,
  now: number,
  detail: Omit<SurfacePreview, 'token' | 'expiresAt'>,
  intent: Intent
): SurfacePreview {
  const preview = { ...detail, token: randomUUID(), expiresAt: now + SURFACE_LIMITS.approvalMs }
  active.plan = { preview, intent, version: active.page?.view.version }
  return { ...preview }
}

function prepare(active: Active, args: Record<string, unknown>, now: number): SurfacePreview {
  active.plan = undefined
  if (args.kind === 'visit') {
    const address = webAddress(string(args.url, SURFACE_LIMITS.url))
    return approve(
      active,
      now,
      {
        operation: 'visit',
        label: '공개 웹 문서 읽기',
        destination: address
      },
      { kind: 'web', address }
    )
  }
  if (args.kind === 'inspect') {
    const selected = active.choices.get(string(args.id))
    if (!selected) changed()
    const { choice, target } = selected
    if (!target)
      throw new SurfaceError(
        '같은 제목의 창이 여러 개입니다. 사용할 창만 남겨 두고 다시 찾아 주세요.'
      )
    return approve(
      active,
      now,
      {
        operation: 'inspect',
        label: '선택한 창 읽기',
        destination: choice.app + ' · ' + choice.title
      },
      { kind: 'window', target }
    )
  }
  const page = active.page
  if (!page || page.view.version !== args.version) changed()
  const view = page.view
  if (args.kind === 'refresh') {
    const isDesktop = 'target' in page
    return approve(
      active,
      now,
      {
        operation: 'refresh',
        label: '다시 읽기',
        destination: isDesktop ? view.source + ' · ' + view.title : view.source
      },
      isDesktop ? { kind: 'window', target: page.target } : { kind: 'web', address: view.source }
    )
  }
  if (args.kind !== 'act') changed()
  const control = view.controls.find((candidate) => candidate.key === args.key)
  if (!control) changed()
  const { action: operation, label, key } = control
  if ('fields' in page) {
    if (!control.destination || (operation !== 'search' && operation !== 'link')) changed()
    const value = operation === 'search' ? string(args.value, SURFACE_LIMITS.search) : undefined
    const destination =
      value === undefined
        ? control.destination
        : searchAddress(control.destination, page.fields.get(key) ?? '', value)
    return approve(
      active,
      now,
      {
        operation,
        label,
        destination,
        value
      },
      { kind: 'web', address: destination }
    )
  }
  if (operation !== 'replace' && operation !== 'click') changed()
  const replace = operation === 'replace'
  const value = replace ? checkDocument(string(args.value, SURFACE_LIMITS.document)) : ''
  if (replace && value === view.text) throw new SurfaceError('현재 본문과 같은 내용입니다.')
  return approve(
    active,
    now,
    {
      operation,
      label,
      destination: view.source + ' · ' + view.title,
      ...(replace ? { value, before: view.text } : { before: view.text })
    },
    { kind: 'change', page, key, value }
  )
}

export class Surfaces {
  private readonly active = new Map<WebContents, Active>()
  private readonly drivers: Drivers

  constructor(drivers: Partial<Drivers> = {}) {
    this.drivers = {
      desktop: new Desktop(),
      get: publicGet,
      read: readIsolatedPage,
      now: Date.now,
      ...drivers
    }
  }

  private start(owner: WebContents): SurfaceSession {
    this.release(owner)
    const id = randomUUID()
    const release = () => this.release(owner)
    owner.once('destroyed', release)
    owner.once('render-process-gone', release)
    owner.once('did-navigate', release)
    this.active.set(owner, {
      id,
      busy: false,
      cancel: new AbortController(),
      choices: new Map(),
      previous: [],
      cleanup: () => {
        owner.off('destroyed', release)
        owner.off('render-process-gone', release)
        owner.off('did-navigate', release)
      }
    })
    return { id, windowsAvailable: this.drivers.desktop.available }
  }

  release(owner: WebContents): void {
    const active = this.active.get(owner)
    if (!active) return
    this.active.delete(owner)
    active.cleanup()
    active.cancel.abort()
    active.plan = undefined
    active.page = undefined
    active.previous = []
    active.choices.clear()
  }

  close(): void {
    for (const owner of this.active.keys()) this.release(owner)
  }

  private async commit(active: Active, args: Record<string, unknown>): Promise<SurfaceReceipt> {
    const {
      plan,
      cancel: { signal }
    } = active
    // Consume first. Neither IPC replay nor timeout can deliver the same action twice.
    active.plan = undefined
    if (
      !plan ||
      args.token !== plan.preview.token ||
      Object.keys(args).some((k) => k !== 'session' && k !== 'token') ||
      plan.version !== active.page?.view.version ||
      this.drivers.now() >= plan.preview.expiresAt
    ) {
      throw new SurfaceError('승인이 만료되었거나 변경되었습니다. 다시 확인해 주세요.')
    }
    const { intent } = plan
    ensureActive(signal)
    if (intent.kind === 'web') {
      const response = await this.drivers.get(intent.address, signal)
      ensureActive(signal)
      const redirect = response.kind === 'redirect'
      const page = redirect
        ? redirectPage(intent.address, response)
        : await this.drivers.read(intent.address, response, signal)
      ensureActive(signal)
      if (active.page && 'fields' in active.page && active.page.view.source !== page.view.source) {
        active.previous.push(active.page)
        if (active.previous.length > 8) active.previous.shift()
      }
      page.view.canGoBack = active.previous.length > 0
      active.page = page
      active.choices.clear()
      return result(
        page.view,
        !redirect,
        redirect ? '다음 주소로 이동하려면 한 번 더 확인해 주세요.' : '문서를 읽었습니다.'
      )
    }
    if (intent.kind === 'window') {
      const page = await this.drivers.desktop.read(intent.target, signal)
      ensureActive(signal)
      active.page = page
      active.previous = []
      active.choices.clear()
      return result(page.view, true, '선택한 창만 읽었습니다.')
    }
    active.page = undefined
    const { verification, page } = await this.drivers.desktop.apply(
      intent.page,
      intent.key,
      intent.value,
      signal
    )
    ensureActive(signal)
    active.page = page
    if (verification.state === 'verified') {
      return result(page!.view, true, '변경 후 본문이 입력한 내용과 일치합니다.')
    }
    if (verification.reason === 'accessibility_action_unasserted') {
      return result(
        page!.view,
        false,
        '버튼을 한 번 요청했습니다. 다시 읽은 계산기 결과를 확인해 주세요.'
      )
    }
    return result(
      page?.view ?? null,
      false,
      verification.reason === 'value_mismatch'
        ? '다시 읽은 본문이 입력한 내용과 다릅니다. 실제 창을 확인해 주세요.'
        : '창이 바뀌었거나 결과를 확인할 수 없습니다. 재시도하지 않았습니다. 실제 창을 확인해 주세요.'
    )
  }

  async invoke(op: string, input: unknown, owner: WebContents): Promise<unknown> {
    if (owner.isDestroyed()) changed()
    const args = record(input)
    if (op === 'surface:start') {
      string(args.characterId)
      return this.start(owner)
    }
    const active = this.active.get(owner)
    if (!active || active.id !== args.session)
      throw new SurfaceError('닫힌 작업입니다. 다시 열어 주세요.')
    if (op === 'surface:close') {
      this.release(owner)
      return
    }
    if (op === 'surface:cancel') {
      if (active.plan?.preview.token === args.token) active.plan = undefined
      return
    }
    if (active.busy) throw new SurfaceError('앞선 작업을 마친 뒤에 시도해 주세요.')
    active.busy = true
    try {
      if (op === 'surface:back') {
        active.plan = undefined
        if (!active.page || !('fields' in active.page) || active.page.view.version !== args.version)
          changed()
        const previous = active.previous.pop()
        if (!previous) changed()
        previous.view.version = randomUUID()
        previous.view.canGoBack = active.previous.length > 0
        active.page = previous
        return result(previous.view, true, '이전에 읽은 문서를 표시합니다.')
      }
      if (op === 'surface:windows') {
        active.plan = undefined
        active.choices.clear()
        const choices = await this.drivers.desktop.list(active.cancel.signal)
        ensureActive(active.cancel.signal)
        active.choices = choices
        return Array.from(choices.values(), ({ choice }) => ({ ...choice }))
      }
      if (op === 'surface:preview') return prepare(active, args, this.drivers.now())
      if (op === 'surface:commit') return await this.commit(active, args)
      throw new SurfaceError('지원하지 않는 작업입니다.')
    } catch (error) {
      if (error instanceof SurfaceError) throw error
      // Never send host paths, exceptions, raw URLs or provider responses across IPC.
      throw new SurfaceError('문서를 읽을 수 없습니다. 주소와 연결 상태를 확인해 주세요.')
    } finally {
      active.busy = false
    }
  }
}
