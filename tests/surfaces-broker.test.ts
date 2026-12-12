import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import type { WebContents } from 'electron'
import { Surfaces } from '../src/main/surfaces'
import {
  Desktop,
  type WindowTransport,
  type WindowTarget
} from '../src/main/surfaces/windows/desktop'
import { WINDOWS_PROGRAM } from '../src/main/surfaces/windows/program'
import type {
  SurfacePreview,
  SurfaceReceipt,
  SurfaceSession,
  WindowChoice
} from '../src/shared/surfaces'

function sender() {
  return Object.assign(new EventEmitter(), { isDestroyed: () => false }) as unknown as WebContents
}

async function begin(service: Surfaces, owner = sender(), characterId = 'alpha') {
  const info = (await service.invoke('surface:start', { characterId }, owner)) as SurfaceSession
  const invoke = <T>(name: string, args: object = {}) =>
    service.invoke('surface:' + name, { session: info.id, ...args }, owner) as Promise<T>
  return {
    info,
    owner,
    invoke,
    preview: (args: object) => invoke<SurfacePreview>('preview', args),
    commit: ({ token }: SurfacePreview) => invoke<SurfaceReceipt>('commit', { token }),
    windows: () => invoke<WindowChoice[]>('windows')
  }
}

const site = 'https://docs.example.org/start'
const visit = { kind: 'visit', url: site }

test('no web request until explicit approval, and one approval sends one exact request', async () => {
  const gets: string[] = []
  const service = new Surfaces({
    get: async (address) => {
      gets.push(address)
      return { kind: 'html', body: '(fixture)' }
    },
    read: async (source) => ({
      fields: new Map([['@e2', 'q']]),
      view: {
        kind: 'web',
        title: '내용',
        text: '시험',
        partial: false,
        source,
        version: String(gets.length),
        capturedAt: 100,
        controls: [
          { key: '@e1', label: '더 보기', action: 'link', destination: site + '?page=42' },
          { key: '@e2', label: '검색', action: 'search', destination: site + '/find' }
        ]
      }
    })
  })
  const s = await begin(service)
  const plan = await s.preview(visit)
  assert.deepEqual(gets, [])
  await assert.rejects(s.invoke('commit', { token: plan.token, value: 'unexpected' }))
  await assert.rejects(s.commit(plan))
  assert.deepEqual(gets, [])
  const approved = await s.preview(visit)
  const [a, b] = await Promise.allSettled([s.commit(approved), s.commit(approved)])
  assert.equal(a.status, 'fulfilled')
  assert.equal(b.status, 'rejected')
  assert.deepEqual(gets, [site])
  const next = await s.preview({
    kind: 'act',
    version: '1',
    key: '@e1',
    destination: 'https://intranet.test/'
  })
  assert.equal(next.destination, site + '?page=42')
  await s.commit(next)
  await assert.rejects(s.preview({ kind: 'act', version: '1', key: '@e1' }))
  const query = await s.preview({ kind: 'act', version: '2', key: '@e2', value: '문서 test' })
  assert.equal(query.value, '문서 test')
  assert.equal(query.destination, site + '/find?q=%EB%AC%B8%EC%84%9C+test')
  assert.equal(gets.length, 2)
  const response = await s.commit(query)
  assert.equal(response.verified, true)
  assert.equal(response.view?.source, query.destination)
  assert.deepEqual(gets, [site, next.destination, query.destination])
  await assert.rejects(s.commit(query))
  service.close()
})

test('redirect is a new decision, and cancel and expiration really revoke permission', async () => {
  let now = 500
  const gets: string[] = []
  const service = new Surfaces({
    now: () => now,
    get: async (url) => {
      gets.push(url)
      return { kind: 'redirect', next: site + '/new' }
    }
  })
  const s = await begin(service)
  const first = await s.preview(visit)
  now = first.expiresAt
  await assert.rejects(s.commit(first), /만료/)
  const cancelled = await s.preview(visit)
  await s.invoke('cancel', { token: cancelled.token })
  await assert.rejects(s.commit(cancelled))
  const old = await s.preview(visit)
  await s.preview(visit)
  await assert.rejects(s.commit(old))
  assert.equal(gets.length, 0)
  const receipt = await s.commit(await s.preview(visit))
  assert.equal(receipt.verified, false)
  assert.equal(receipt.view?.redirect, true)
  assert.equal(receipt.view?.controls[0].destination, site + '/new')
  assert.deepEqual(gets, [site])
  service.close()
})

test('capabilities do not cross owners, characters or navigations, and owner shutdown aborts a request', async () => {
  let started = false
  let cancelled = false
  const service = new Surfaces({
    get: async (_url, signal) => {
      started = true
      return new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          cancelled = true
          reject(new Error('fixture'))
        })
      })
    }
  })
  const first = await begin(service)
  const plan = await first.preview(visit)
  const other = await begin(service)
  await assert.rejects(other.commit(plan))
  await assert.rejects(other.invoke('commit', { token: plan.token, session: first.info.id }))
  const replacement = await begin(service, first.owner, 'beta')
  await assert.rejects(first.commit(plan))
  assert.ok(!started)
  ;(first.owner as unknown as EventEmitter).emit('did-navigate')
  await assert.rejects(replacement.preview(visit))
  const pending = other.commit(await other.preview(visit))
  assert.ok(started)
  ;(other.owner as unknown as EventEmitter).emit('render-process-gone')
  assert.ok(cancelled)
  await assert.rejects(pending)
  service.close()
  service.close()
})

test('do not expose raw provider errors', async () => {
  const service = new Surfaces({
    get: async () => {
      throw new Error('private fixture path and secret')
    }
  })
  const s = await begin(service)
  await assert.rejects(
    s.commit(await s.preview(visit)),
    (error: Error) => !error.message.includes('secret')
  )
  service.close()
})

const pad: WindowTarget = {
  app: 'notepad',
  title: '메모.txt - 메모장',
  born: '10000',
  process: 551,
  handle: '72'
}
const calc: WindowTarget = {
  app: 'calculator',
  title: '계산기',
  born: '9000',
  process: 522,
  handle: '43'
}

function captured(text = '기존 본문', title = pad.title) {
  return {
    stamp: 'test-stamp',
    text,
    title,
    uncertain: false,
    items: [{ id: 'document', text: '메모장', writable: true, runtime: '42.5.1' }]
  }
}

test('same-looking windows have no inspection target until the user narrows the list', async () => {
  let candidates = [
    pad,
    { ...pad, handle: '73' },
    { ...pad, handle: '74', title: '*메모.TXT   - 메모장' },
    calc
  ]
  const reads: string[] = []
  const desktop = new Desktop(async (request) => {
    if (request.op === 'list') return { windows: candidates }
    assert.equal(request.op, 'read')
    reads.push(request.target.handle)
    return captured()
  }, true)
  const service = new Surfaces({ desktop })
  const s = await begin(service)
  const choices = await s.windows()
  assert.equal(choices.length, 2)
  const [blocked, unique] = choices
  assert.equal(blocked.ambiguous, true)
  assert.deepEqual(Object.keys(blocked).sort(), ['ambiguous', 'app', 'id', 'title'])
  assert.equal(unique.title, calc.title)
  await s.preview({ kind: 'inspect', id: unique.id })
  await assert.rejects(s.preview({ kind: 'inspect', id: blocked.id }), /같은 제목/)
  assert.deepEqual(reads, [])

  candidates = [pad]
  const [current] = await s.windows()
  await assert.rejects(s.preview({ kind: 'inspect', id: blocked.id }))
  await s.commit(await s.preview({ kind: 'inspect', id: current.id }))
  assert.deepEqual(reads, ['72'])

  candidates = Array.from({ length: 25 }, (_, i) => ({ ...pad, title: '메모 ' + i }))
  await assert.rejects(s.windows(), /너무 많습니다/)
  await assert.rejects(s.preview({ kind: 'inspect', id: current.id }))
  service.close()
})

test('Windows list and read are separate. Handles never reach the renderer, and only the reviewed value is written.', async () => {
  const operations: string[] = []
  const desktop = new Desktop(async (operation) => {
    operations.push(operation.op)
    switch (operation.op) {
      case 'list':
        return {
          windows: [pad, { ...pad, title: 'password.txt' }, { ...pad, title: 'run.ps1 - 메모장' }]
        }
      case 'read':
        return captured()
      case 'apply':
        assert.deepEqual(operation.target, pad)
        assert.equal(operation.stamp, 'test-stamp')
        assert.equal(operation.key, 'document')
        assert.equal(operation.value, '첫 줄\n다음 줄')
        return captured(operation.value, '*' + pad.title)
    }
  }, true)
  const service = new Surfaces({ desktop })
  const s = await begin(service)
  const windows = await s.windows()
  assert.equal(windows.length, 1)
  assert.deepEqual(Object.keys(windows[0]).sort(), ['app', 'id', 'title'])
  await assert.rejects(s.preview({ kind: 'inspect', id: '72' }))
  const inspect = await s.preview({ kind: 'inspect', id: windows[0].id })
  assert.deepEqual(operations, ['list'])
  const receipt = await s.commit(inspect)
  const view = receipt.view!
  assert.equal(view.text, '기존 본문')
  assert.ok(!JSON.stringify(view).includes('test-stamp'))
  const select = { kind: 'act', version: view.version, key: view.controls[0].key }
  for (const value of [
    '기존 본문',
    'password=confidential',
    'test@example.org',
    '123 456 789',
    'C:\\test\\a',
    'a'.repeat(4000)
  ]) {
    await assert.rejects(s.preview({ ...select, value }))
  }
  const change = await s.preview({ ...select, value: '첫 줄\r\n다음 줄' })
  assert.equal(change.value, '첫 줄\n다음 줄')
  assert.equal(change.before, '기존 본문')
  assert.deepEqual(operations, ['list', 'read'])
  const changed = await s.commit(change)
  assert.equal(changed.verified, true)
  assert.equal(changed.view?.text, '첫 줄\n다음 줄')
  await assert.rejects(s.commit(change))
  await assert.rejects(s.preview({ ...select, value: '다른 문장' }))
  assert.deepEqual(operations, ['list', 'read', 'apply'])
  service.close()
})

test('UIA mismatch, changed target and ambiguous outcome never trigger a retry', async () => {
  for (const issue of ['mismatch', 'runtime', 'focus', 'timeout', 'stale']) {
    let attempts = 0
    const transport: WindowTransport = async (op) => {
      if (op.op === 'list') return { windows: [pad] }
      if (op.op === 'read') return captured()
      attempts++
      const raw = captured(issue === 'mismatch' ? '불일치' : op.value)
      if (issue === 'focus') raw.uncertain = true
      if (issue === 'runtime') raw.items[0].runtime = '1.2'
      if (issue === 'stale') return { error: 'unavailable' }
      if (issue === 'timeout') throw new Error('timeout')
      return raw
    }
    const service = new Surfaces({ desktop: new Desktop(transport, true) })
    const s = await begin(service)
    const { id } = (await s.windows())[0]
    const view = (await s.commit(await s.preview({ kind: 'inspect', id }))).view!
    const plan = await s.preview({
      kind: 'act',
      key: view.controls[0].key,
      version: view.version,
      value: '새 내용'
    })
    const result = await s.commit(plan)
    assert.equal(result.verified, false)
    assert.equal(result.view?.text, issue === 'mismatch' ? '불일치' : undefined)
    await assert.rejects(s.commit(plan))
    assert.equal(attempts, 1)
    service.close()
  }
})

test('Calculator invokes only an allowlisted button and reports observation separately', async () => {
  let result = '0'
  const desk = new Desktop(async (op) => {
    if (op.op === 'list') return { windows: [calc] }
    if (op.op === 'apply') {
      assert.equal(op.key, 'num3Button')
      assert.equal(op.value, '')
      result = '3'
    }
    return {
      ...captured(result, calc.title),
      items: [{ id: 'num3Button', text: '3', writable: true, runtime: '4.2' }]
    }
  }, true)
  const service = new Surfaces({ desktop: desk })
  const s = await begin(service)
  const { id } = (await s.windows())[0]
  const view = (await s.commit(await s.preview({ kind: 'inspect', id }))).view!
  await assert.rejects(s.preview({ kind: 'act', key: 'num3Button', version: view.version }))
  const action = await s.preview({
    kind: 'act',
    key: view.controls[0].key,
    version: view.version,
    value: 'unexpected'
  })
  const after = await s.commit(action)
  assert.equal(after.verified, false)
  assert.equal(after.view?.text, '3')
  assert.match(after.notice, /계산기/)
  service.close()
})

test('unsupported OS, sensitive windows, and read-only providers fail closed', async () => {
  const signal = new AbortController().signal
  const unsupported = new Desktop(async () => assert.fail('no transport expected'), false)
  await assert.rejects(unsupported.list(signal), /Windows/)
  const readonly = new Desktop(async () => {
    const result = captured()
    result.items[0].writable = false
    return result
  }, true)
  assert.equal((await readonly.read(pad, signal)).view.controls.length, 0)
  const sensitive = new Desktop(async () => captured('인증번호 123456'), true)
  await assert.rejects(sensitive.read(pad, signal))
  const unexpected = new Desktop(
    async () => ({
      ...captured('0', calc.title),
      items: [{ id: 'settingsButton', text: '설정', runtime: '1.2', writable: true }]
    }),
    true
  )
  await assert.rejects(unexpected.read(calc, signal))
  assert.ok(WINDOWS_PROGRAM.length < 25_000)
  assert.match(WINDOWS_PROGRAM, /set_AutoSetFocus", 0/)
  assert.match(WINDOWS_PROGRAM, /current\.stamp == stamp/)
  assert.doesNotMatch(
    WINDOWS_PROGRAM,
    /SendKeys|SendInput|SetForegroundWindow|Clipboard|Start-Process|Invoke-Expression|Invoke-WebRequest|ExecutionPolicy|mouse_event|keybd_event/
  )
})
