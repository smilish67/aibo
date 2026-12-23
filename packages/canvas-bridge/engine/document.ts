import {
  NoopLogger,
  BlobEngine,
  MemoryBlobSource,
  AwarenessStore,
  StoreContainer,
  uuidv4,
  type Doc,
  type Workspace,
  type YBlock,
  Subject,
  Awareness,
  YDoc
} from '#blocksuite'
import { Told, tr } from '@aibo/words'

// One ephemeral document per mount. Core owns persistence and project membership.
// No network provider, clipboard document import, or cross-project navigation.
export function boardDocument(id: string): Doc {
  const spaceDoc = new YDoc({ guid: id })
  const awarenessStore = new AwarenessStore(new Awareness(spaceDoc))
  const meta = { id, title: tr('Board'), tags: [], createDate: Date.now() }
  const unsupported = (): never => {
    throw new Told(tr('Only the board of a project works here.'))
  }
  const workspace: Workspace = {
    id,
    idGenerator: uuidv4,
    doc: spaceDoc,
    docs: new Map(),
    slots: { docListUpdated: new Subject() },
    blobSync: new BlobEngine(new MemoryBlobSource(), [], new NoopLogger()),
    getDoc: (key) => workspace.docs.get(key) ?? null,
    createDoc: unsupported,
    removeDoc: unsupported,
    meta: {
      docMetas: [meta],
      docs: [meta],
      properties: {},
      initialize() {},
      getDocMeta: (key) => (key === id ? meta : undefined),
      addDocMeta: unsupported,
      setDocMeta: unsupported,
      removeDocMeta: unsupported,
      setProperties: unsupported,
      docMetaAdded: new Subject(),
      docMetaRemoved: new Subject(),
      docMetaUpdated: new Subject()
    },
    dispose() {
      workspace.slots.docListUpdated.complete()
      workspace.meta.docMetaAdded.complete()
      workspace.meta.docMetaRemoved.complete()
      workspace.meta.docMetaUpdated.complete()
      workspace.docs.clear()
      workspace.blobSync.stop()
      awarenessStore.destroy()
      spaceDoc.destroy()
    }
  }
  let loaded = false
  const doc: Doc = {
    id,
    spaceDoc,
    rootDoc: spaceDoc,
    meta,
    workspace,
    awarenessStore,
    yBlocks: spaceDoc.getMap<YBlock>('blocks'),
    get loaded() {
      return loaded
    },
    get ready() {
      return loaded
    },
    load(init) {
      if (loaded) return
      loaded = true
      init?.()
    },
    getStore: (options) => stores.getStore(options),
    removeStore: (options) => stores.removeStore(options),
    clear: unsupported,
    remove: unsupported,
    dispose: workspace.dispose
  }
  const stores = new StoreContainer(doc)
  workspace.docs.set(id, doc)
  return doc
}
