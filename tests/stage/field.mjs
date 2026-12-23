// Run against a disposable Core. This program never configures routes or modifies
// Tailscale. The foreground operator chooses a password, owns a second device
// and explicitly sends a synthetic challenge to it. No real service is involved.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createInterface } from 'node:readline/promises'
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { Writable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import assert from 'node:assert/strict'
import { orcaHost, pair } from '../../scripts/orca.ts'
import { startVerification, verificationSite } from './verification.mjs'
import { authAnchor, fixtureCommand } from './planner-fixture.ts'

const { values } = parseArgs({
  options: {
    origin: { type: 'string' },
    worktree: { type: 'string' },
    smoke: { type: 'boolean' },
    help: { type: 'boolean' }
  }
})
const local = 'http://127.0.0.1:4311'
const origin = values.origin ?? local
const email = 'mobile@example.invalid'
const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', timeout: 30000 }).trim()
const signal = new AbortController()
const stop = () => signal.abort()
const handle = process.env.TEST_CHARACTER ?? 'amadeus'
const volume = process.env.TEST_CHARACTER_VOLUME ?? 'aibo_characters'
const voice = process.env.AIBO_VOICE_NETWORK ?? 'aibo_voice'

async function password() {
  if (values.smoke) return randomBytes(20).toString('hex')
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('대화형 터미널에서 실행하세요.')
  const hidden = new Writable({
    write(_chunk, _encoding, cb) {
      cb()
    }
  })
  const input = createInterface({ input: process.stdin, output: hidden, terminal: true, historySize: 0 })
  input.on('SIGINT', stop)
  try {
    process.stdout.write(
      '이번 시험 전용 임시 비밀번호를 12자 이상 입력하세요. 화면에 표시되지 않습니다. '
    )
    const value = await input.question('', { signal: signal.signal })
    if (value.length < 12 || value.length > 1024) throw Error('비밀번호 길이를 확인하세요.')
    return value
  } finally {
    input.close()
    process.stdout.write('\n')
  }
}

async function main() {
  if (values.help) {
    console.log(
      'npm run field:mobile -- [--origin https://<host>.<tailnet>.ts.net:PORT] [--worktree path:/absolute/test-tree] [--smoke]'
    )
    return
  }
  const u = new URL(origin)
  if (
    origin !== local &&
    (values.smoke || origin !== u.origin || u.protocol !== 'https:' || !u.hostname.endsWith('.ts.net'))
  )
    throw Error(
      '경로와 인증 정보 없이 비공개 Tailscale HTTPS origin을 입력하세요. --smoke는 로컬 전용입니다.'
    )
  const phone = resolve('apps/mobile/dist')
  await stat(phone + '/index.html').catch(() => {
    throw Error('먼저 npm run build -w @aibo/mobile을 실행하세요.')
  })
  docker('volume', 'inspect', volume)
  assert.equal(docker('network', 'inspect', '--format', '{{.Internal}}', voice), 'true')
  const host = values.worktree ? await orcaHost(values.worktree) : undefined
  const credentials = { email, password: await password() }
  const cid = docker(
    'run',
    '-d',
    '--rm',
    '--init',
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges=true',
    '--network',
    voice,
    '--network',
    'aibo_default',
    '--tmpfs',
    '/tmp:mode=1777,exec',
    '--tmpfs',
    '/data:uid=1000,gid=1000,mode=0700',
    '--shm-size',
    '512m',
    '--mount',
    'type=volume,source=' + volume + ',target=/data/characters,readonly',
    '--mount',
    'type=bind,source=' + phone + ',target=/aibo/apps/mobile/dist,readonly',
    '-p',
    '127.0.0.1:4311:4310',
    '-e',
    'PUBLIC_ORIGIN=' + origin,
    '-e',
    'AIBO_BROWSER_ORIGINS=' + verificationSite,
    '-e',
    'DATABASE_URL=sqlite::memory:',
    '-e',
    'DATA_ROOT=/data',
    '-e',
    'HOST=0.0.0.0',
    '-e',
    'VOICE_URL=http://aibo-voice-worker:8000',
    ...fixtureCommand(process.env.AIBO_STAGE_IMAGE ?? 'aibo-aibo-core', 'issue')
  )
  let socket, input
  try {
    const count = await startVerification(docker, cid)
    for (let i = 0; i < 60; i++) {
      if (
        await fetch(local + '/health', { signal: AbortSignal.timeout(1500) })
          .then((r) => r.ok)
          .catch(() => false)
      )
        break
      await delay(250, undefined, { signal: signal.signal })
    }
    let cookie = ''
    async function api(path, body, method = body ? 'POST' : 'GET') {
      const r = await fetch(local + path, {
        method,
        redirect: 'error',
        signal: AbortSignal.any([signal.signal, AbortSignal.timeout(25000)]),
        headers: { origin, cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body && JSON.stringify(body)
      })
      if (!r.ok) throw Error('시험 요청 실패 ' + r.status + ' ' + ((await r.json()).code ?? ''))
      return r.json()
    }
    const login = async (signup) => {
      const r = await fetch(local + '/api/auth/' + (signup ? 'register' : 'login'), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(signup ? { ...credentials, name: '휴대폰 시험' } : credentials)
      })
      if (!r.ok) throw Error('임시 계정 확인 실패')
      const session = r.headers.get('set-cookie').split(';')[0]
      const { deviceId } = await r.json()
      return { session, deviceId }
    }
    const coordinator = await login(true)
    cookie = coordinator.session
    const space = '/api/workspaces/' + (await api('/api/workspaces'))[0].id
    const { id: p } = await api(space + '/projects', { name: '음성 검수', keyPrefix: 'DR' })
    const root = space + '/projects/' + p
    await api(space + '/characters', { handle })
    await api(space + '/characters/' + handle + '/activate', {})
    const issue = await api(root + '/issues', { title: '첫 장면의 자막과 목소리가 맞는지 검토하기' })
    assert.equal(issue.issueKey, 'DR-1')
    const anchor = await authAnchor(api, space, p, 'issue')
    await api(
      root + '/tabs',
      {
        projectId: p,
        activeTabId: 'board',
        tabs: [
          { kind: 'board', id: 'board', title: '보드' },
          {
            kind: 'web',
            id: 'test',
            anchorId: anchor.id,
            title: '입력 시험',
            url: verificationSite + '/check'
          }
        ]
      },
      'PUT'
    )
    const path = root + '/anchors/' + anchor.id + '/browser'
    if (host) {
      // The field fixture has no ability to send arbitrary host commands or keys.
      const restricted = async (job) => {
        if (
          ['create', 'read', 'close', 'list'].includes(job.op) ||
          (job.op === 'submit' && job.enter && ['pwd', 'git status --short'].includes(job.text))
        )
          return host(job)
        throw Error('rejected')
      }
      socket = pair(local, docker('exec', cid, 'cat', '/data/.secrets/relay'), p, restricted)
      await once(socket, 'open')
      socket.on('error', stop)
      socket.on('close', stop)
    }
    if (values.smoke) {
      const mobile = await login(false)
      const { challengeId } = await api(path, { tabId: 'test', deviceId: mobile.deviceId })
      cookie = mobile.session
      const [item] = await api(space + '/challenges')
      assert.equal(item.id, challengeId)
      await api(space + '/approvals/' + item.approvalId, { decision: 'approve' })
      await api('/api/auth/2fa/' + challengeId, { code: '000000' })
      for (let i = 0; i < 10 && count() === 0; i++) await delay(150)
      assert.equal(count(), 1)
      assert.equal((await api(root + '/anchors')).find((a) => a.id === anchor.id)?.status, 'active')
      if (host) {
        const sessions = root + '/terminal/sessions'
        const { id } = await api(sessions, {})
        await api(sessions + '/' + id + '/input', { text: 'pwd', enter: true })
        for (let i = 0; i < 40; i++) {
          const frame = await api(sessions + '/' + id)
          if (/\/[a-z0-9_.-]+\//i.test(frame.text)) break
          if (i === 39) throw Error('터미널 응답 시간 초과')
          await delay(400)
        }
      }
      console.log(
        '임시 환경에서 두 세션과 입력 삭제 확인' +
          (host ? ' 및 오르카 pwd 실행' : '') +
          ' · 모의 모델 사용, 자연어 이해와 휴대폰 실측 제외'
      )
      return
    }
    credentials.password = ''
    console.log('임시 환경이 준비됐습니다. 별도 비공개 라우팅이 필요하면 지금 연결하세요.')
    console.log(origin + '/mobile/', email)
    console.log(
      '모의 모델은 발화와 무관하게 DR-1을 열고 시험용 답변을 재생합니다. 실제 모델의 언어 이해는 별도 검증하세요. 인증 시험에는 실제 인증번호를 쓰지 마세요.'
    )
    if (host) console.log('오르카 시험 명령은 pwd 및 git status --short만 지원합니다.')
    input = createInterface({ input: process.stdin, output: process.stdout, historySize: 0 })
    input.on('SIGINT', stop)
    while (!signal.signal.aborted) {
      const ask = (
        await input.question('Enter 인증 시험 · s 상태 · q 종료 > ', { signal: signal.signal })
      ).trim()
      if (ask === 'q') break
      if (ask === 's') {
        const row = (await api(root + '/anchors')).find((a) => a.id === anchor.id)
        console.log('입력 후 지움', count(), '회 · 세션', row?.status)
      } else if (ask === '') {
        const phones = (await api(root + '/devices')).filter((d) => !d.current)
        if (phones.length !== 1) {
          console.log('다른 기기 한 대만 로그인해 주세요.')
          continue
        }
        try {
          await api(path, { tabId: 'test', deviceId: phones[0].id })
          console.log(
            '휴대폰의 ‘오늘’에서 허용하고 시험용 숫자 여섯 개를 입력하세요. 만료 시험은 120초를 기다리세요.'
          )
        } catch {
          console.log('대기 중인 요청이나 기기 연결을 확인하세요.')
        }
      }
    }
  } finally {
    input?.close()
    socket?.terminate()
    try {
      if (host)
        for (const { id } of await host({ op: 'list' })) await host({ op: 'close', id }).catch(() => {})
    } finally {
      docker('stop', '--timeout', '2', cid)
    }
  }
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
main().catch((e) => {
  if (e.name !== 'AbortError') {
    console.error(e.message)
    process.exitCode = 1
  }
})
