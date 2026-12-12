import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFile, rm, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { TestContext } from 'node:test'
import { Knowledge } from '../src/main/knowledge'

export async function fixture(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'aibo-knowledge-api-'))
  const profile = join(folder, 'desk')
  const type = 'projects/demo'
  const token = randomBytes(32).toString('base64url')
  const file = join(folder, 'test-only.token')
  await writeFile(file, token, { mode: 0o600 })
  const sourceId = randomUUID()
  const recorded = '2026-01-02T03:04:05Z'
  const doc = {
    key: 'knowledge/checklist',
    scope: type,
    authority: 'canonical_markdown',
    body: '# 합성 결정\n발표는 오전에 합니다.',
    version: randomBytes(32).toString('hex'),
    modified_at: recorded,
    stale: true,
    corrections: [] as unknown[],
    metadata: {
      kind: 'decision',
      confirmation: 'observed',
      proposal_id: randomUUID(),
      reason: '초안',
      sources: [sourceId],
      recorded_at: recorded,
      occurred_at: recorded,
      uttered_at: null
    }
  }
  const state = {
    doc,
    selection: file as string | null,
    denied: '',
    identity: 'test-agent',
    provider: 'local',
    redirect: '',
    drop: '',
    queued: false,
    changed: false,
    foreign: false,
    correction: false,
    truncated: false,
    authenticated: true,
    leak: false,
    scopes: [type, 'me'],
    sourceCount: 0
  }
  const calls: Array<{ name: string; data: Record<string, unknown> }> = []
  const server = createServer(async (req, res) => {
    const payload: Buffer[] = []
    for await (const chunk of req) payload.push(chunk)
    const data = JSON.parse(Buffer.concat(payload).toString('utf8'))
    const action = req.url?.slice(4) ?? ''
    calls.push({ name: action, data })
    if (
      req.headers.authorization !== 'Bearer ' + token ||
      req.headers.origin ||
      req.method !== 'POST' ||
      req.url !== '/v1/' + action
    )
      state.authenticated = false
    const send = (result: unknown, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(result))
    }
    if (state.drop === action) return
    if (state.redirect === action) {
      res.writeHead(302, { Location: '/v1/unapproved' })
      res.end()
      return
    }
    if (state.denied === action) return send({ error: '민감 ' + token + ' ' + file }, 403)
    if (action === 'status')
      return send({
        identity: state.identity,
        scopes: state.scopes,
        provider: state.provider,
        memory_enabled: true,
        ready: true,
        capture: { private_path: file },
        secret: state.leak ? token : 'omitted'
      })
    if (action === 'search')
      return send({
        documents: [
          { ...doc, scope: state.foreign ? 'projects/other' : doc.scope, body_truncated: true }
        ],
        truncated: true
      })
    if (action === 'read')
      return send({
        ...doc,
        scope: state.foreign ? 'projects/other' : doc.scope,
        body_truncated: state.truncated
      })
    if (action === 'inspect-source') {
      state.sourceCount++
      return send({
        id: sourceId,
        scope: state.foreign ? 'projects/other' : type,
        text: '합성 출처 본문',
        recorded_at: recorded,
        memory_retired: state.correction || undefined
      })
    }
    if (action === 'propose') {
      if (state.queued) return send({ queued: true })
      if (data.base_version !== doc.version || state.changed) return send({ error: 'Changed' }, 409)
      const id = randomUUID()
      doc.version = randomBytes(32).toString('hex')
      doc.metadata.proposal_id = id
      doc.body = data.body
      doc.metadata.reason = data.reason
      doc.stale = false
      return send({ id, applied: true, version: doc.version })
    }
    send({ error: 'unexpected' }, 404)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing fixture port')
  const runtime = {
    port: address.port,
    chooseTokenFile: async () => state.selection,
    timeoutMs: 1200
  }
  const library = new Knowledge(profile, runtime)
  t.after(async () => {
    library.close()
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    await rm(folder, { recursive: true, force: true })
  })
  const call = <T = unknown>(op: string, args: object = {}) =>
    library.invoke<T>('knowledge:' + op, args)
  const disk = () => readFile(join(profile, 'knowledge.sqlite'))
  return {
    state,
    file,
    folder,
    profile,
    token,
    type,
    sourceId,
    doc,
    calls,
    library,
    runtime,
    call,
    disk
  }
}
