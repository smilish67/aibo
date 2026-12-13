import { artifactKinds, scopeId, type Artifact, type ArtifactKind } from './artifact'

const ACCESS_CHANGED = 'aibo:artifact-access'
const accessKey = (scope: string) => `aibo.artifact.access.${scope}`
const dataKey = (scope: string) => `aibo.artifact.data.${scope}`

export function watchAccess(refresh: () => void): () => void {
  window.addEventListener(ACCESS_CHANGED, refresh)
  window.addEventListener('storage', refresh)
  return () => {
    window.removeEventListener(ACCESS_CHANGED, refresh)
    window.removeEventListener('storage', refresh)
  }
}

export function readAccess(scope: string): string | null {
  try {
    return localStorage.getItem(accessKey(scope))
  } catch {
    return null
  }
}

export function decodeAccess(raw: string | null): ArtifactKind[] | null {
  if (raw === null) {
    return null
  }
  const value = raw.replace(/^!/, '')
  const selected = artifactKinds.filter((kind) => value.split(',').includes(kind))
  return selected.join(',') === value ? selected : null
}

export function updateAccess(scope: string, selected: ArtifactKind[] | null): void {
  const old = decodeAccess(readAccess(scope))
  // An app may have saved its inputs. Do not hand them back after revocation.
  if (!selected || old?.some((kind) => !selected.includes(kind))) {
    localStorage.removeItem(dataKey(scope))
  }
  if (selected === null) {
    localStorage.removeItem(accessKey(scope))
  } else {
    localStorage.setItem(
      accessKey(scope),
      artifactKinds.filter((kind) => selected.includes(kind)).join(',')
    )
  }
  window.dispatchEvent(new Event(ACCESS_CHANGED))
}

export function readState(scope: string): string | null {
  try {
    const json = localStorage.getItem(dataKey(scope))
    if (json) {
      JSON.parse(json)
    }
    return json || null
  } catch {
    return null
  }
}

export function writeState(scope: string, json: string): void {
  if (json.length > 32768 || new TextEncoder().encode(json).length > 32768) {
    throw new Error('oversize')
  }
  JSON.parse(json)
  localStorage.setItem(dataKey(scope), json)
}

export function pauseAccess(scope: string): void {
  const access = readAccess(scope)
  if (access !== null && !access.startsWith('!')) {
    localStorage.setItem(accessKey(scope), `!${access}`)
    window.dispatchEvent(new Event(ACCESS_CHANGED))
  }
}

export function retireVersions(areaId: string, current: Artifact, next?: Artifact): void {
  if (next && current.id !== next.id) {
    return
  }
  if (next && next.versions[0].id !== current.versions[0].id) {
    pauseAccess(scopeId(areaId, current))
  }
  const retained = new Set(next?.versions.map((v) => v.id))
  for (const version of current.versions) {
    if (!retained.has(version.id)) {
      updateAccess(scopeId(areaId, { ...current, versions: [version] }), null)
    }
  }
}
