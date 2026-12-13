import { describe, expect, it } from 'vitest'
import {
  applyTemplate,
  defaultHome,
  homeTemplate,
  normalizeHome,
  setHomeApp,
  type HomeLayout
} from './home-layout'

describe('area home persistence', () => {
  const original: HomeLayout = {
    appId: 'private-home',
    blocks: [
      { kind: 'app', id: 'player', wide: true, appId: 'private-player' },
      { kind: 'note', id: 'draft', wide: false, text: 'Unpublished' },
      { kind: 'heading', id: 'title', wide: true, text: 'Project A' }
    ]
  }

  it('reuses placement without carrying source notes, bindings or permissions into another area', () => {
    const template = homeTemplate('Research', original)
    expect(template).toEqual({
      name: 'Research',
      slots: [
        { kind: 'app', wide: true },
        { kind: 'note', wide: false },
        { kind: 'heading', wide: true }
      ]
    })
    const local: HomeLayout = {
      appId: null,
      blocks: [
        { kind: 'note', id: 'first', wide: true, text: 'Keep this note' },
        { kind: 'note', id: 'second', wide: true, text: 'Keep this too' }
      ]
    }
    const next = applyTemplate(local, template)
    expect(next.appId).toBeNull()
    expect(next.blocks[0].appId).toBeUndefined()
    expect(next.blocks[1]).toEqual({ ...local.blocks[0], wide: false })
    expect(next.blocks[3]).toEqual(local.blocks[1])
  })

  it('round trips the hidden block layout through a home app and preserves deliberate empty layouts', () => {
    const restored = normalizeHome(JSON.parse(JSON.stringify(original)))
    expect(setHomeApp(restored, null)).toEqual({ blocks: original.blocks, appId: null })
    expect(normalizeHome({ blocks: [], appId: null })).toEqual({ blocks: [], appId: null })
    expect(normalizeHome({ blocks: [null, { kind: 'unknown' }] })).toEqual(defaultHome())
  })
})
