/** Public host boundary. The mode changes the view, never the document identity. */
export type DocumentMode = 'page' | 'edgeless'
export interface DocumentChoice {
  id: string
  title: string
}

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
  documents?: DocumentChoice[]
  mountLinkedPage?: (element: HTMLElement, targetId: string, signal: AbortSignal) => Promise<void>
  nested?: boolean
  onOpenDocument?: (id: string) => void
  onCreateDocument?: (title: string, mode: DocumentMode) => Promise<DocumentChoice>
  onModeChange?: (mode: DocumentMode) => void
}

export interface DocumentHandle {
  setMode(mode: DocumentMode): void | Promise<void>
  /** Merge a remote update into the current document without discarding local edits. */
  apply(snapshot: Uint8Array): void | Promise<void>
  /** Current full state, including non-text content. */
  snapshot(): { data: Uint8Array; plainText: string }
  /** Insert user-selected material into the active document. */
  insertText(text: string): void | Promise<void>
  insertDocumentCard?(targetId: string): void | Promise<void>
  focusStart?(prepend?: string): void | Promise<void>
  setDocuments?(documents: DocumentChoice[]): void
  references?(): string[]
  markdown?(): string | Promise<string>
  html?(): string | Promise<string>
  exportFile?(format: 'markdown' | 'html'): Promise<Blob>
  destroy(): void
}

export type MountDocument = (container: HTMLElement, options: DocumentOptions) => Promise<DocumentHandle>
