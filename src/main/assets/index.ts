import { createHash } from 'node:crypto'
import { zipSync } from 'fflate'
import { z } from 'zod'
import { readCharacter, portableProfile, type CharacterImport } from './character'
import { check, readLocal, maxBundle } from './bundle'
import { idSchema } from '../../shared/domain'
import type { Store } from '../store'

export const adapters = {
  'core.js': '25ae938cb4fe282ce189b357bcc97e603d1e1f7ec78bf04150d401c23cdc792f',
  'adapter.js': 'af1267e6d52759b245766c578d905bfa025b532d5c3cc727c370957c4409e21b'
}
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const runtime = 'live2d-runtime'
const keySchema = z.object({ id: idSchema })
export class Assets {
  private cached = new Map<string, Buffer>()
  constructor(readonly store: Store) {
    store.db.exec(
      'CREATE TABLE IF NOT EXISTS costume(asset TEXT NOT NULL,part TEXT NOT NULL,body BLOB NOT NULL,PRIMARY KEY(asset,part))'
    )
    this.loadRuntime()
  }
  get hasCore() {
    return this.cached.size === 2
  }
  loadRuntime() {
    this.cached.clear()
    for (const [key, expected] of Object.entries(adapters)) {
      const data = this.read(runtime, key)
      if (data && sha(data) === expected) this.cached.set(key, data)
    }
  }
  private read(asset: string, name: string) {
    const row = this.store.db
      .prepare('SELECT body FROM costume WHERE asset=? AND part=?')
      .get(asset, name)
    return row ? Buffer.from(row.body as Uint8Array) : undefined
  }
  resolve(url: string): Buffer | undefined {
    const match = url.match(/^\/assets\/([a-zA-Z0-9_-]{1,80})\/([A-Za-z0-9_.-]+)$/)
    if (
      match &&
      match[1] !== runtime &&
      /\.(?:json|moc3|png|gif|jpg|jpeg|webp|vrm)$/.test(match[2])
    )
      return this.read(match[1], match[2])
    const js = url.match(/^\/runtime\/(core|adapter)\.js$/)
    if (js && this.hasCore) return this.cached.get(js[1] + '.js')
  }
  async installRuntime(filenames: string[]) {
    check(filenames.length === 2, 'Core와 Cubism 4 어댑터 두 파일을 함께 선택해 주세요.')
    return this.installBytes(
      await Promise.all(filenames.map((filename) => readLocal(filename, 2 * 1024 * 1024)))
    )
  }
  installBytes(sources: Buffer[]) {
    check(sources.length === 2)
    const map = new Map<string, Buffer>()
    for (const data of sources) {
      check(data.length <= 2 * 1024 * 1024)
      const hash = sha(data)
      const key = Object.keys(adapters).find((k) => adapters[k as keyof typeof adapters] === hash)
      check(key, '검증된 Cubism Core 5.1.0과 pixi-live2d-display 0.4.0 어댑터만 등록할 수 있어요.')
      map.set(key, data)
    }
    check(map.size === 2)
    this.store.tx(() => {
      for (const [k, v] of map)
        this.store.db.prepare('INSERT OR REPLACE INTO costume VALUES(?,?,?)').run(runtime, k, v)
    })
    this.loadRuntime()
    return this.hasCore
  }
  async import(file: string, asSheet = false) {
    return this.saveImport(await readCharacter(file, asSheet))
  }
  saveImport({ parts, asset, profile }: CharacterImport) {
    if (asset)
      this.store.tx(() => {
        const stmt = this.store.db.prepare('INSERT INTO costume VALUES(?,?,?)')
        for (const [k, v] of parts) stmt.run(asset.id, k, v)
        this.store.put('assets', asset)
      })
    return { asset, profile }
  }
  export(key: string, art: boolean) {
    const p = this.store.require('characters', key)
    const asset = art ? p.asset : null
    const entry = asset?.sprite ? 'pet.json' : (asset?.entry ?? null)
    const meta = {
      format: 'aibo.character/1',
      profile: portableProfile(p),
      entry,
      sheet: asset?.kind === 'sprite' && !asset.sprite
    }
    const files: Record<string, Uint8Array> = {
      'aibo.json': Buffer.from(JSON.stringify(meta, null, 2))
    }
    if (asset) {
      for (const row of this.store.db
        .prepare('SELECT part,body FROM costume WHERE asset=?')
        .iterate(asset.id))
        files[row.part as string] = row.body as Uint8Array
    }
    const bytes = zipSync(files, { level: 0 })
    check(bytes.length < maxBundle, '공유할 꾸러미가 너무 커요. 설정만 내보내 주세요.')
    return bytes
  }
  remove(data: unknown) {
    const { id } = keySchema.parse(data)
    this.store.require('assets', id)
    if (this.store.list('characters').some((p) => p.assetId === id))
      throw Error('사용 중인 모습이에요. 캐릭터의 모습을 먼저 바꿔 주세요.')
    this.store.tx(() => {
      this.store.db.prepare('DELETE FROM costume WHERE asset=?').run(id)
      this.store.remove('assets', id)
    })
  }
}
