import '@aibo/words/test/page'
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
let attempts = 0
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
// Read the actual native models to distinguish persisted geometry and
// block nesting from changes in the position of a viewport or a preview.
function inspect() {
  type Block = {
    id: string
    xywh: string
    text?: { toString(): string }
    children: Block[]
    props: { displayMode?: string }
    elementModels: {
      type: string
      id: string
      xywh: string
      source?: { id?: string }
      target?: { id?: string }
    }[]
  }
  const host = container.querySelector<HTMLElement>('editor-host') as HTMLElement & {
    store: { getBlocksByFlavour(flavour: string): { model: Block }[] }
    selection: { value: { toJSON(): { elements?: string[]; blockId?: string } }[] }
  }
  const models = (name: string) => host.store.getBlocksByFlavour('affine:' + name).map((b) => b.model)
  const geometry = (model: { id: string; xywh: string }) => ({
    id: model.id,
    rect: JSON.parse(model.xywh) as number[]
  })
  return {
    notes: models('note').map((model) => ({
      ...geometry(model),
      display: model.props.displayMode,
      rows: model.children.map((b) => ({
        text: b.text?.toString(),
        children: b.children.map((c) => c.text?.toString())
      }))
    })),
    frames: models('frame').map(geometry),
    elements: models('surface')[0].elementModels.map((model) => ({
      ...geometry(model),
      type: model.type,
      source: model.source?.id,
      target: model.target?.id
    })),
    selected: host.selection.value.flatMap((sel) => sel.toJSON().elements ?? [sel.toJSON().blockId])
  }
}
const editorFixture = {
  inspect,
  get attempts() {
    return attempts
  },
  async mountSecond() {
    const other = await mountDocument(document.querySelector('aside')!, {
      id: 'two',
      mode: 'page',
      readOnly: false,
      initialText: '두 번째',
      onChange() {},
      onError(error) {
        errors.push(error)
      }
    })
    window.addEventListener('pagehide', () => other.destroy(), { once: true })
  },
  pendingUpload() {
    delete document.body.dataset.pending
    const waitForFile = () =>
      new Promise<void>((resolve) => {
        document.addEventListener('finish-upload', () => resolve(), { once: true })
        document.body.dataset.pending = 'true'
      })
    // Simulate a slow local file read in this isolated page.
    File.prototype.text = async function () {
      if (this.name === '가져오는중.md') await waitForFile()
      return Blob.prototype.text.call(this)
    }
    return start({ putBlob: waitForFile })
  },
  retryFixture() {
    attempts = 0
    return start({
      onError: () => {},
      putBlob: async (id, blob) => {
        if (++attempts !== 2) throw Error('저장소 연결 끊김')
        blobs.set(id, blob)
      }
    })
  },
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
