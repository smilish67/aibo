import type { BlockModel, Store } from '@blocksuite/store'

// An editor view is shorter-lived than its Store. Capture the owner before
// the first await, so a successful upload cannot land in a different page.
type Owner = {
  signal: AbortSignal
  track: (task: Promise<void>) => void
  fallback: () => BlockModel
  move?: () => void
}
const owners = new WeakMap<Store, Owner>()

export function registerAttachments(store: Store, owner: Owner) {
  owners.set(store, owner)
  owner.signal.addEventListener('abort', () => owners.delete(store), { once: true })
}

export function beginAttachment(store: Store, anchor?: BlockModel) {
  const owner = owners.get(store)
  const original = anchor && store.getParent(anchor)
  const index = anchor && original ? original.children.findIndex((b) => b.id === anchor.id) : -1
  let finish = () => {}
  if (owner)
    owner.track(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
  return {
    canInsert: () => !!owner && !owner.signal.aborted && !store.readonly,
    // The uploader may come back to a document where the paragraph has
    // been merged or removed by a peer. Reuse its gap, never resurrect it.
    insertBeside(
      target: BlockModel,
      props: Parameters<Store['addSiblingBlocks']>[1],
      placement: 'before' | 'after'
    ) {
      const live = store.getBlock(target.id)?.model
      if (live && store.getParent(live)) return store.addSiblingBlocks(live, props, placement)
      if (!owner || owner.signal.aborted || store.readonly) return []
      const parent = original && store.getBlock(original.id)?.model
      const survivor = parent ?? owner.fallback()
      const offset =
        parent && index >= 0 ? Math.min(index, parent.children.length) : survivor.children.length
      const blocks = props.map(({ flavour, ...blockProps }) => ({ flavour: flavour!, blockProps }))
      store.addBlocks(blocks, survivor, offset)
      owner.move?.()
      // The slash command must not try to remove the previous paragraph.
      return []
    },
    finish
  }
}
