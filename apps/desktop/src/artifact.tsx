import { useState } from 'react'
import type { AppManifest, BoardCard } from '@aibo/protocol'
import { Entry, Status, useHost, useResource } from './shared'

export function useCatalog(enabled: boolean) {
  const { root } = useHost()
  return useResource<AppManifest[]>(enabled ? root + '/apps/catalog' : undefined)
}

// Compare JSON against the trusted shape without relying on object key order.
// Core repeats the check against the stored card at promotion time.
export function matchesManifest(expected: unknown, actual: unknown): boolean {
  if (expected === actual) return true
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false
  return (
    Array.isArray(expected) === Array.isArray(actual) &&
    Object.keys(expected).length === Object.keys(actual).length &&
    Object.entries(expected).every(([key, value]) =>
      matchesManifest(value, (actual as Record<string, unknown>)[key])
    )
  )
}

function schedule(cron: string) {
  const interval = Number(/^\*\/(\d+) \* \* \* \*$/.exec(cron)?.[1])
  if (interval && 60 % interval === 0) return interval + '분마다'
  return cron === '* * * * *' ? '매분' : cron
}

export function Artifact({
  catalog,
  save
}: {
  catalog: ReturnType<typeof useCatalog>
  save: (payload: BoardCard['payload']) => Promise<void>
}) {
  const [kind, setKind] = useState('tool')
  const [id, select] = useState<string>()
  const tools = catalog.data
  const manifest = id ? tools?.find((tool) => tool.id === id) : tools?.[0]
  const purpose = manifest?.mcpTools.map((tool) => tool.description).join(' · ')
  return (
    <div className="d-stack">
      <label>
        산출물 종류
        <select value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="tool">반복 도구</option>
          <option value="document">문서</option>
          <option value="subtitle">자막</option>
        </select>
      </label>
      {kind !== 'tool' ? (
        <Entry
          label="보드에 산출물 만들기"
          submit={async (data) => {
            const title = String(data.get('title')).trim()
            const text = String(data.get('text'))
            await save({ title, text, artifactType: kind, summary: text.trim().slice(0, 360) })
          }}
        >
          <label>
            제목
            <input name="title" required maxLength={200} pattern=".*\S.*" />
          </label>
          <label>
            내용
            <textarea
              name="text"
              required
              rows={7}
              maxLength={32768}
              onChange={(e) =>
                e.target.setCustomValidity(e.target.value.trim() ? '' : '내용을 입력하세요.')
              }
            />
          </label>
        </Entry>
      ) : !tools ? (
        <Status error={catalog.error} reload={catalog.reload} />
      ) : !tools.length ? (
        <p role="status">등록된 도구가 없습니다. 문서나 자막을 만들 수 있습니다.</p>
      ) : (
        <>
          <label>
            등록된 도구
            <select value={manifest?.id ?? ''} onChange={(e) => select(e.target.value)}>
              {!manifest && <option value="">도구를 선택하세요</option>}
              {tools.map((tool) => (
                <option key={tool.id} value={tool.id}>
                  {tool.name}
                </option>
              ))}
            </select>
          </label>
          {manifest && (
            <Entry
              label="보드에 산출물 만들기"
              submit={() => save({ title: manifest.name, summary: purpose, manifest })}
            >
              <div aria-live="polite">
                <p>{purpose}</p>
                <small>전역 앱 승격 후 실행 주기 · {schedule(manifest.schedule)}</small>
              </div>
              <details>
                <summary>매니페스트 보기</summary>
                <pre>{JSON.stringify(manifest, null, 2)}</pre>
              </details>
            </Entry>
          )}
        </>
      )}
    </div>
  )
}
