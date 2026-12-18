import type { MountDocument } from './document-types.ts'

// The two entry points are built together so the board and editor share
// editor-host, Lit and Yjs, even when both are mounted in the same window.
export const mountDocument: MountDocument = async (container, options) => {
  const { mount } = await import('../dist/editor.js')
  return mount(container, options)
}
