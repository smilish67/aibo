/** Public host boundary. The mode changes the view, never the document identity. */
export type DocumentMode = 'page' | 'edgeless'

export interface DocumentOptions {
  id: string
  mode: DocumentMode
  readOnly: boolean
  snapshot?: Uint8Array
  initialText?: string
  onChange: (snapshot: Uint8Array, plainText: string) => void
  onError?: (error: unknown) => void
  getBlob?: (id: string) => Promise<Blob | null>
  putBlob?: (id: string, blob: Blob) => Promise<void>
}

export interface DocumentHandle {
  setMode(mode: DocumentMode): void | Promise<void>
  /** Merge a remote update into the current document without discarding local edits. */
  apply(snapshot: Uint8Array): void | Promise<void>
  /** Current full state, including non-text content. */
  snapshot(): { data: Uint8Array; plainText: string }
  /** Insert user-selected material into the active document. */
  insertText(text: string): void | Promise<void>
  destroy(): void
}

export type MountDocument = (
  container: HTMLElement,
  options: DocumentOptions
) => Promise<DocumentHandle>
