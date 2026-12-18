// One browser instance of BlockSuite and its shared constructor dependencies.
export { NoopLogger } from '@blocksuite/global/utils'
export { serializeXYWH } from '@blocksuite/global/gfx'
export { BlobEngine, MemoryBlobSource } from '@blocksuite/sync'
export {
  AwarenessStore,
  StoreContainer,
  uuidv4,
  BlockSchemaExtension,
  defineBlockSchema,
  type Doc,
  type Workspace,
  type YBlock,
  type Store
} from '@blocksuite/store'
export {
  BlockComponent,
  BlockViewExtension,
  EditorHost,
  BlockStdScope,
  SurfaceSelectionExtension
} from '@blocksuite/std'
export { GfxController, GfxBlockElementModel, type GfxCompatibleProps } from '@blocksuite/std/gfx'
export { Subject } from 'rxjs'
export { Awareness } from 'y-protocols/awareness.js'
export { Doc as YDoc } from 'yjs'
export { html, nothing } from 'lit'
export { styleMap } from 'lit/directives/style-map.js'
export { literal } from 'lit/static-html.js'
