import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { z } from 'zod'
import {
  connectorLimits,
  handshakeVersions,
  modernVersion,
  type ConnectorServer,
  type ConnectorHit
} from '../../shared/connectors'
import { osVault, type Vault } from '../providers/storage'
import {
  active,
  ConnectorError,
  label,
  mode,
  ownerKey,
  parse,
  ref,
  secret,
  stale,
  uid
} from './checks'
import { endpoint } from './transport'
import type { StoredTool } from './schema'

const credential = z.enum(['none', 'session', 'protected'])
const save = z.strictObject({
  original: z.strictObject(ref).optional(),
  label,
  endpoint: z.string().trim().max(1024),
  mode,
  credential,
  token: secret.optional()
})
const tool = z.strictObject({
  id: uid,
  name: z.string().max(128),
  title: z.string().max(120),
  description: z.string().max(2000),
  enabled: z.boolean(),
  input: z.record(z.string(), z.unknown()),
  output: z.unknown().optional(),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/)
})
const saved = z.strictObject({
  ...ref,
  owner: ownerKey,
  label,
  endpoint: z.string().max(1024),
  mode,
  credential,
  binding: uid,
  encrypted: z.base64().max(32768).optional(),
  at: z.number().int().optional(),
  version: z.enum([modernVersion, ...handshakeVersions]).optional(),
  tools: z.array(tool).max(connectorLimits.tools),
  skipped: z.number().int().nonnegative()
})
export type Entry = z.infer<typeof saved>
const vaultMessage =
  '운영체제 보안 저장소를 사용할 수 없어요. 이번 실행에만 토큰을 저장하거나 다시 입력해 주세요.'
const credentialMessage = '설정에서 이 서버의 Bearer 토큰을 다시 입력해 주세요.'
function binding(e: Entry) {
  return JSON.stringify([e.id, e.owner, e.endpoint, e.mode, e.binding])
}

export class ConnectorStore {
  private db: DatabaseSync
  private keys = new Map<string, { target: string; token: string }>()
  constructor(
    root: string,
    readonly vault: Vault = osVault
  ) {
    if (root !== ':memory:') mkdirSync(root, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(root === ':memory:' ? root : join(root, 'connectors.sqlite'))
    this.db.exec(`
      PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;
      PRAGMA synchronous=FULL; PRAGMA trusted_schema=OFF;
      CREATE TABLE IF NOT EXISTS connections(
        id TEXT PRIMARY KEY,owner TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS by_character ON connections(owner);`)
  }
  close() {
    this.keys.clear()
    this.db.close()
  }
  private load(owner: string, body: unknown) {
    const e = parse(
      saved,
      JSON.parse(String(body)),
      '저장한 연결이 올바르지 않아요. 연결 설정을 확인해 주세요.'
    )
    if (e.owner !== owner || endpoint(e.endpoint) !== e.endpoint) throw new ConnectorError(stale)
    return e
  }
  get(owner: string, id: string, rev?: number) {
    const row = this.db
      .prepare('SELECT body FROM connections WHERE owner=? AND id=?')
      .get(owner, id)
    if (!row) throw new ConnectorError(stale)
    const entry = this.load(owner, row.body)
    if (entry.id !== id || (rev !== undefined && entry.rev !== rev)) throw new ConnectorError(stale)
    return entry
  }
  private all(owner: string): Entry[] {
    return this.db
      .prepare('SELECT body FROM connections WHERE owner=? ORDER BY rowid')
      .all(owner)
      .map((row) => this.load(owner, row.body))
  }
  private put(e: Entry, create = false) {
    const size = Number(
      this.db
        .prepare('SELECT sum(length(body)) AS n FROM connections WHERE owner=? AND id<>?')
        .get(e.owner, e.id)?.n
    )
    const raw = JSON.stringify(e)
    if (size + raw.length > 6 * 1024 * 1024)
      throw new ConnectorError(
        '저장할 도구 목록이 너무 커요. 사용하지 않는 서버 연결을 지워 주세요.'
      )
    if (create)
      this.db
        .prepare('INSERT INTO connections(id,owner,revision,body) VALUES(?,?,?,?)')
        .run(e.id, e.owner, e.rev, raw)
    else if (
      !this.db
        .prepare('UPDATE connections SET revision=?,body=? WHERE owner=? AND id=? AND revision=?')
        .run(e.rev, raw, e.owner, e.id, e.rev - 1).changes
    )
      throw new ConnectorError(stale)
  }
  private ready(e: Entry) {
    if (e.credential === 'none') return true
    return e.credential === 'protected' ? !!e.encrypted : this.keys.get(e.id)?.target === binding(e)
  }
  info(e: Entry, connected = false): ConnectorServer {
    return {
      id: e.id,
      rev: e.rev,
      label: e.label,
      endpoint: e.endpoint,
      mode: e.mode,
      credential: e.credential,
      ready: this.ready(e),
      connected,
      at: e.at,
      version: e.version,
      skipped: e.skipped,
      tools: e.tools.map(({ id, name, title, description, input, enabled }) => ({
        id,
        name,
        title,
        description,
        input,
        enabled
      }))
    }
  }
  async directory(owner: string, connected: (id: string) => boolean, signal: AbortSignal) {
    const canRemember = await this.vault.available().catch(() => false)
    active(signal)
    return { servers: this.all(owner).map((e) => this.info(e, connected(e.id))), canRemember }
  }
  catalog(owner: string): ConnectorHit[] {
    const hits: ConnectorHit[] = []
    for (const server of this.all(owner)) {
      if (!this.ready(server)) continue
      for (const t of server.tools) {
        if (t.enabled)
          hits.push({ id: t.id, title: t.name, excerpt: '허용한 외부 도구 · 직접 검토 후 실행' })
      }
    }
    return hits
  }
  async token(e: Entry) {
    if (e.credential === 'none') return ''
    if (e.credential === 'session') {
      const found = this.keys.get(e.id)
      if (!found || found.target !== binding(e)) throw new ConnectorError(credentialMessage)
      return found.token
    }
    if (!e.encrypted) throw new ConnectorError(credentialMessage)
    try {
      if (!(await this.vault.available())) throw new ConnectorError(vaultMessage)
      const payload = JSON.parse(await this.vault.decrypt(Buffer.from(e.encrypted, 'base64')))
      if (payload.target !== binding(e)) throw new ConnectorError(credentialMessage)
      return parse(secret, payload.token)
    } catch {
      throw new ConnectorError(vaultMessage)
    }
  }
  async save(owner: string, data: unknown, signal: AbortSignal) {
    const input = parse(save, data, '서버 이름, MCP 주소와 Bearer 토큰 형식을 확인해 주세요.')
    const old = input.original && this.get(owner, input.original.id, input.original.rev)
    const others = this.all(owner).filter((s) => s.id !== old?.id)
    const url = endpoint(input.endpoint)
    if (others.length >= connectorLimits.servers)
      throw new ConnectorError('캐릭터마다 서버를 24개까지 둘 수 있어요.')
    if (
      others.some(
        (s) =>
          s.label.normalize('NFKC').toLowerCase() === input.label.normalize('NFKC').toLowerCase() ||
          s.endpoint === url
      )
    )
      throw new ConnectorError('같은 이름이나 주소로 등록한 서버가 있어요.')
    const same = old && url === old.endpoint && input.mode === old.mode
    const renew =
      !same ||
      input.token !== undefined ||
      (old?.credential === 'none') !== (input.credential === 'none')
    const e: Entry = {
      id: old?.id ?? randomUUID(),
      owner,
      rev: (old?.rev ?? 0) + 1,
      label: input.label,
      endpoint: url,
      mode: input.mode,
      credential: input.credential,
      binding: renew ? randomUUID() : old!.binding,
      tools: renew ? [] : old!.tools,
      skipped: renew ? 0 : old!.skipped,
      at: renew ? undefined : old!.at,
      version: renew ? undefined : old!.version
    }
    let token = ''
    if (input.credential !== 'none') {
      token = input.token ?? (same ? await this.token(old!) : '')
      if (!token) throw new ConnectorError(credentialMessage)
      if (e.label.includes(token) || url.includes(token))
        throw new ConnectorError('서버 이름과 주소에는 토큰을 넣을 수 없어요.')
      if (input.credential === 'protected') {
        try {
          if (!(await this.vault.available())) throw new ConnectorError(vaultMessage)
          const data = await this.vault.encrypt(JSON.stringify({ target: binding(e), token }))
          if (!data.length || data.length > 24576) throw new ConnectorError(vaultMessage)
          e.encrypted = data.toString('base64')
        } catch {
          throw new ConnectorError(vaultMessage)
        }
      }
    }
    active(signal)
    this.put(e, !old)
    this.keys.delete(e.id)
    if (input.credential === 'session') this.keys.set(e.id, { target: binding(e), token })
    return e
  }
  remove(e: Entry) {
    if (
      !this.db
        .prepare('DELETE FROM connections WHERE owner=? AND id=? AND revision=?')
        .run(e.owner, e.id, e.rev).changes
    )
      throw new ConnectorError(stale)
    this.keys.delete(e.id)
  }
  catalogUpdate(
    e: Entry,
    list: { tools: StoredTool[]; skipped: number; version: Entry['version'] },
    at: number
  ) {
    const previous = new Map(e.tools.map((t) => [t.fingerprint, t]))
    const tools = list.tools.map((t) => {
      const known = e.version === list.version && previous.get(t.fingerprint)
      return known ? { ...t, id: known.id, enabled: known.enabled } : t
    })
    const saved = { ...e, ...list, tools, at, rev: e.rev + 1 }
    this.put(saved)
    return saved
  }
  permit(e: Entry, tool: string, enabled: boolean) {
    if (!e.tools.some((t) => t.id === tool)) throw new ConnectorError(stale)
    const updated = {
      ...e,
      rev: e.rev + 1,
      tools: e.tools.map((t) =>
        t.id === tool ? { ...t, id: enabled ? t.id : randomUUID(), enabled } : t
      )
    }
    this.put(updated)
    return updated
  }
}
