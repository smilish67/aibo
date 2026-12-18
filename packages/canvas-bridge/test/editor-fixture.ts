import {
  mountBoard,
  mountDocument,
  type DocumentHandle,
  type DocumentMode,
  type DocumentOptions
} from '@aibo/canvas-bridge'

const container = document.querySelector('main')!
const blobs = new Map<string, Blob>()
let handle: DocumentHandle
const opened: string[] = []
const created: { title: string; mode: DocumentMode }[] = []
async function create(title: string, mode: DocumentMode) {
  created.push({ title, mode })
  return { title, id: 'created' }
}
const errors: unknown[] = []
let changes = 0
let reads = 0
let current: DocumentMode = 'page'
const modeButtons = ['page', 'edgeless'] as const
async function mode(next: DocumentMode) {
  await handle.setMode(next)
  current = next
  for (const id of modeButtons) document.getElementById(id)!.ariaPressed = String(id === current)
}
for (const id of modeButtons) document.getElementById(id)!.onclick = () => mode(id)
document.addEventListener('keydown', (event) => {
  if (event.altKey && event.code === 'KeyS' && !event.isComposing) {
    event.preventDefault()
    void mode(current === 'page' ? 'edgeless' : 'page')
  }
})
async function board() {
  return mountBoard(document.querySelector('aside')!, {
    projectId: 'test',
    cards: [
      {
        projectId: 'test',
        id: 'card',
        x: 20,
        y: 20,
        cardType: 'material',
        payload: { title: '기록', summary: '보드 자료' }
      }
    ],
    emit() {}
  })
}
async function start(options: Partial<DocumentOptions> = {}) {
  handle?.destroy()
  changes = 0
  handle = await mountDocument(container, {
    id: 'one',
    mode: 'page',
    readOnly: false,
    onChange() {
      changes++
    },
    onError(error) {
      errors.push(error)
    },
    getBlob: async (id) => {
      reads++
      return blobs.get(id) ?? null
    },
    putBlob: async (id, blob) => {
      blobs.set(id, blob)
    },
    ...options
  })
  await mode(options.mode ?? 'page')
}
const editorFixture = {
  start,
  mode,
  board,
  blobs,
  errors,
  opened,
  created,
  create,
  get reads() {
    return reads
  },
  get changes() {
    return changes
  },
  get handle() {
    return handle
  }
}
declare global {
  interface Window {
    editorFixture: typeof editorFixture
  }
}
window.editorFixture = editorFixture
const params = new URLSearchParams(location.search)
if (params.has('board')) await board()
await start({
  readOnly: params.has('readonly'),
  initialText: params.get('text') ?? '',
  mode: params.has('canvas') ? 'edgeless' : 'page'
})
