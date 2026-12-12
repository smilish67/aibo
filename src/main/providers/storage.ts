import { randomUUID } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { ACP_PROFILES, DEVICE_MODEL, type AcpProfile } from '../../shared/providers'
import { canonicalEndpoint, checkLocalModel, validModel } from './http'
import { ProviderFault, record } from './reply'

export const cliSchema = z.enum(Object.keys(ACP_PROFILES) as [AcpProfile, ...AcpProfile[]])
export const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
export const keySchema = z
  .string()
  .trim()
  .max(4096)
  .regex(/^[!-~]*$/)
const pathSchema = z.string().min(1).max(8192)
const common = { id: z.uuid(), name: nameSchema }
const itemSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...common, kind: z.literal('ondevice'), model: z.literal(DEVICE_MODEL) }),
  z.strictObject({
    ...common,
    kind: z.literal('acp'),
    cli: cliSchema,
    target: z.strictObject({ path: pathSchema, binary: pathSchema, script: pathSchema.optional() })
  }),
  z.strictObject({
    ...common,
    kind: z.enum(['openai', 'ollama']),
    endpoint: z.string().max(512),
    model: z.string().refine(validModel),
    encrypted: z.base64().max(32768).optional(),
    sessionKey: z.literal(true).optional()
  })
])

export const maxConnections = 60
const diskSchema = z.strictObject({
  version: z.literal(1),
  connections: z.array(itemSchema).max(maxConnections)
})

export type Connection = z.infer<typeof itemSchema>
export type SavedHttp = Extract<Connection, { kind: 'openai' | 'ollama' }>
export const storageUnavailable =
  '운영체제 보안 저장소를 사용할 수 없어요. 키를 이번 실행 동안만 보관하도록 선택해 주세요.'

export interface Vault {
  available(): Promise<boolean>
  encrypt(text: string): Promise<Buffer>
  decrypt(data: Buffer): Promise<string>
}

export const osVault: Vault = {
  async available() {
    if (!process.versions.electron) return false
    try {
      const { safeStorage } = await import('electron')
      if (!(await safeStorage.isAsyncEncryptionAvailable())) return false
      return (
        process.platform !== 'linux' ||
        !['unknown', 'basic_text'].includes(safeStorage.getSelectedStorageBackend())
      )
    } catch {
      return false
    }
  },
  async encrypt(text) {
    const { safeStorage } = await import('electron')
    return safeStorage.encryptStringAsync(text)
  },
  async decrypt(data) {
    const { safeStorage } = await import('electron')
    return (await safeStorage.decryptStringAsync(data)).result
  }
}

export async function seal(vault: Vault, item: SavedHttp, key: string): Promise<string> {
  if (!(await vault.available())) throw new ProviderFault(storageUnavailable)
  try {
    // Bind each secret to the approved destination even if settings are edited on disk.
    const bytes = await vault.encrypt(JSON.stringify({ id: item.id, endpoint: item.endpoint, key }))
    if (!bytes.length || bytes.length > 24 * 1024) throw new Error()
    return bytes.toString('base64')
  } catch {
    throw new ProviderFault(
      '키를 보호할 수 없어 저장하지 않았어요. 운영체제 보안 저장소를 확인해 주세요.'
    )
  }
}

export async function unseal(vault: Vault, item: SavedHttp): Promise<string> {
  if (!item.encrypted) return ''
  if (!(await vault.available())) throw new ProviderFault(storageUnavailable)
  try {
    const text = await vault.decrypt(Buffer.from(item.encrypted, 'base64'))
    const payload = record(JSON.parse(text))
    const parsed = keySchema.safeParse(payload.key)
    if (
      payload.id !== item.id ||
      payload.endpoint !== item.endpoint ||
      !parsed.success ||
      !parsed.data
    ) {
      throw new Error()
    }
    return parsed.data
  } catch {
    throw new ProviderFault('저장한 키를 열 수 없어요. 주소를 확인하고 키를 다시 입력해 주세요.')
  }
}

function validate(input: unknown): Connection[] {
  const { connections } = diskSchema.parse(input)
  const ids = new Set<string>()
  if (connections.filter((item) => item.kind === 'ondevice').length > 1) throw new Error()
  for (const item of connections) {
    if (ids.has(item.id)) throw new Error()
    ids.add(item.id)
    if (item.kind === 'acp' || item.kind === 'ondevice') continue
    if (
      item.endpoint !== canonicalEndpoint(item.kind, item.endpoint) ||
      (item.encrypted && item.sessionKey) ||
      (item.kind === 'ollama' && (item.encrypted || item.sessionKey))
    )
      throw new Error()
    if (item.kind === 'ollama') checkLocalModel(item.model)
  }
  return connections
}

const filename = 'providers.json'

export function loadConnections(root: string): Connection[] {
  if (root === ':memory:') return []
  const file = join(root, filename)
  const fileInfo = lstatSync(file, { throwIfNoEntry: false })
  if (!fileInfo) return []
  if (!fileInfo.isFile() || fileInfo.size > 4 * 1024 * 1024) throw new Error()
  return validate(JSON.parse(readFileSync(file, 'utf8')))
}

/** No plain-text credentials or renderer-supplied arbitrary fields are written, even to the temp file. */
export function writeConnections(root: string, connections: Connection[]): void {
  const state = { version: 1, connections }
  const temporary = join(root, '.' + filename + '.' + randomUUID())
  try {
    validate(state)
    if (root === ':memory:') return
    mkdirSync(root, { mode: 0o700, recursive: true })
    writeFileSync(temporary, JSON.stringify(state), { mode: 0o600, flag: 'wx', flush: true })
    renameSync(temporary, join(root, filename))
  } catch {
    if (root !== ':memory:') {
      try {
        rmSync(temporary, { force: true })
      } catch {
        /* never expose a local file path */
      }
    }
    throw new ProviderFault('모델 연결 설정을 저장하지 못했어요. 저장 공간과 권한을 확인해 주세요.')
  }
}
