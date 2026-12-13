import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'

const dataKinds = [
  'sessions',
  'tickets',
  'arcadia',
  'files',
  'calendar',
  'channels',
  'automation'
] as const
export type BlockKind = (typeof dataKinds)[number] | 'app'
export type HomeKind = BlockKind | 'note' | 'heading'

export type HomeBlock = {
  id: string
  kind: HomeKind
  wide: boolean
  text?: string
  appId?: string
}

export type HomeLayout = { blocks: HomeBlock[]; appId: string | null }
export type HomeApp = { id: string; title: string }

type Slot = Pick<HomeBlock, 'kind' | 'wide'>
export type HomeTemplate = { name: string; slots: Slot[] }

const overview: HomeTemplate = {
  name: '작업 개요',
  slots: [
    { kind: 'sessions', wide: false },
    { kind: 'tickets', wide: false },
    { kind: 'files', wide: false },
    { kind: 'arcadia', wide: false }
  ]
}

export const homePresets: HomeTemplate[] = [
  overview,
  {
    name: '리서치',
    slots: [
      { kind: 'arcadia', wide: true },
      { kind: 'files', wide: false },
      { kind: 'sessions', wide: false },
      { kind: 'note', wide: true }
    ]
  },
  {
    name: '일정과 협업',
    slots: [
      { kind: 'calendar', wide: true },
      { kind: 'tickets', wide: false },
      { kind: 'channels', wide: false },
      { kind: 'automation', wide: true }
    ]
  },
  {
    name: '앱과 세션',
    slots: [
      { kind: 'app', wide: true },
      { kind: 'sessions', wide: false },
      { kind: 'files', wide: false }
    ]
  }
]

export function defaultHome(): HomeLayout {
  return { blocks: overview.slots.map((slot) => ({ ...slot, id: slot.kind })), appId: null }
}

export function setHomeApp(layout: HomeLayout, appId: string | null): HomeLayout {
  return { ...layout, appId }
}

const allKinds: readonly string[] = [...dataKinds, 'app', 'heading', 'note']

export function isHomeKind(value: unknown): value is HomeKind {
  return typeof value === 'string' && allKinds.includes(value)
}

function readSlot(input: unknown): Slot | null {
  if (!input || typeof input !== 'object' || !('kind' in input) || !isHomeKind(input.kind)) {
    return null
  }
  return { kind: input.kind, wide: 'wide' in input && input.wide === true }
}

function isText(kind: HomeKind): boolean {
  return kind === 'heading' || kind === 'note'
}

export function normalizeHome(input: unknown): HomeLayout {
  if (!input || typeof input !== 'object' || !('blocks' in input) || !Array.isArray(input.blocks)) {
    return defaultHome()
  }
  const blocks: HomeBlock[] = []
  const used = new Set<string>()
  for (const raw of input.blocks) {
    const slot = readSlot(raw)
    if (!slot) {
      continue
    }
    let id = typeof raw.id === 'string' && raw.id ? raw.id : `block-${blocks.length}`
    while (used.has(id)) {
      id += '-'
    }
    used.add(id)
    const block: HomeBlock = { ...slot, id }
    if (slot.kind === 'app' && typeof raw.appId === 'string' && raw.appId) {
      block.appId = raw.appId
    }
    if (isText(slot.kind) && typeof raw.text === 'string') {
      block.text = raw.text
    }
    blocks.push(block)
  }
  if (input.blocks.length && !blocks.length) {
    return defaultHome()
  }
  const appId =
    'appId' in input && typeof input.appId === 'string' && input.appId ? input.appId : null
  return { blocks, appId }
}

export function newBlock(kind: HomeKind, appId?: string): HomeBlock {
  return {
    id: createNonSecureContextUuid(),
    kind,
    wide: isText(kind) || kind === 'app',
    ...(kind === 'app' && appId ? { appId } : {})
  }
}

// A reusable template contains layout only. App bindings, raw notes and identifiers stay in their area.
export function homeTemplate(name: string, layout: HomeLayout): HomeTemplate {
  return { name, slots: layout.blocks.map(({ kind, wide }) => ({ kind, wide })) }
}

export function applyTemplate(layout: HomeLayout, template: HomeTemplate): HomeLayout {
  const written = layout.blocks.filter((block) => isText(block.kind) && block.text)
  const blocks = template.slots.map((slot) => {
    const index = written.findIndex((block) => block.kind === slot.kind)
    return index === -1
      ? { ...slot, id: createNonSecureContextUuid() }
      : { ...written.splice(index, 1)[0], wide: slot.wide }
  })
  return { appId: null, blocks: [...blocks, ...written] }
}

const storageKey = 'aibo.home.templates.v1'
let temporaryTemplates: HomeTemplate[] | undefined

export function loadTemplates(): HomeTemplate[] {
  if (temporaryTemplates) {
    return temporaryTemplates
  }
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (!Array.isArray(saved)) {
      return []
    }
    return saved.flatMap((entry) => {
      if (typeof entry?.name !== 'string' || !Array.isArray(entry.slots)) {
        return []
      }
      const slots = entry.slots.map(readSlot).filter(Boolean)
      return slots.length ? [{ name: entry.name, slots }] : []
    })
  } catch {
    return []
  }
}

export function saveTemplates(templates: HomeTemplate[]): boolean {
  try {
    localStorage.setItem(storageKey, JSON.stringify(templates))
    temporaryTemplates = undefined
    return true
  } catch {
    temporaryTemplates = templates
    return false
  }
}
