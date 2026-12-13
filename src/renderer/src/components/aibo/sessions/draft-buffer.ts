import { create } from 'zustand'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { updateArea, useAreas, type Area } from '../area-store'

type Prompt = Pick<Area, 'draft' | 'draftKey' | 'draftOrigin'> & {
  key: string
  text: string
}
type Owner = { scope: string; key: string }
type Areas = ReturnType<typeof useAreas.getState>

// Keep the first entry active, retaining the original incoming fields separately from user edits.
const useBuffers = create<{ stacks: Map<string, Prompt[]> }>(() => ({ stacks: new Map() }))
const owners = new WeakMap<Area, Owner>()

function incoming(area: Area): Prompt {
  return {
    key: createNonSecureContextUuid(),
    draft: area.draft,
    draftKey: area.draftKey,
    draftOrigin: area.draftOrigin,
    text: area.draft ?? ''
  }
}

function sameSource(prompt: Prompt, area: Area) {
  const a = prompt.draftOrigin
  const b = area.draftOrigin
  return (
    prompt.draftKey === area.draftKey &&
    prompt.draft === area.draft &&
    a?.kind === b?.kind &&
    a?.id === b?.id &&
    a?.title === b?.title &&
    a?.suggested === b?.suggested
  )
}

function activate(entry: Prompt, previous: Prompt[]): Prompt[] {
  return [entry, ...previous.filter((item) => item.key !== entry.key && item.text.trim())]
}

// Also catch handoffs loaded after a save in another window while the sessions tab is closed.
function sync({ areas, profileId }: Areas) {
  const next = new Map<string, Prompt[]>()
  if (profileId) {
    const { stacks } = useBuffers.getState()
    for (const area of areas) {
      const scope = JSON.stringify([
        profileId,
        area.projectId,
        area.id,
        area.binding,
        area.instance
      ])
      const stack = stacks.get(scope) ?? []
      const prompts =
        stack.length && sameSource(stack[0], area) ? stack : activate(incoming(area), stack)
      owners.set(area, { scope, key: prompts[0].key })
      next.set(scope, prompts)
    }
  }
  useBuffers.setState({ stacks: next })
}

sync(useAreas.getState())
useAreas.subscribe((state, previous) => {
  if (previous.areas !== state.areas || previous.profileId !== state.profileId) {
    sync(state)
  }
})

function replace(scope: string, items: Prompt[]) {
  const stacks = new Map(useBuffers.getState().stacks)
  stacks.set(scope, items)
  useBuffers.setState({ stacks })
}

export function draftBufferKey(area: Area): string {
  return owners.get(area)?.key ?? area.draftKey ?? 'direct'
}

function useStack(area: Area) {
  const owner = owners.get(area)
  return useBuffers((state) => {
    const items = owner && state.stacks.get(owner.scope)
    return items?.[0].key === owner?.key ? items : undefined
  })
}

// An edit replaces the entry, but keeps the key so the editor stays mounted.
export function promptBufferEntry(area: Area): Readonly<Prompt> | undefined {
  const owner = owners.get(area)
  return (
    owner &&
    useBuffers
      .getState()
      .stacks.get(owner.scope)
      ?.find((item) => item.key === owner.key)
  )
}

export function editPromptBuffer(area: Area, text: string): void {
  const owner = owners.get(area)
  const entries = owner && useBuffers.getState().stacks.get(owner.scope)
  if (owner && entries && entries[0].key === owner.key && entries[0].text !== text) {
    replace(owner.scope, [{ ...entries[0], text }, ...entries.slice(1)])
  }
}

export function usePromptBuffer(area: Area): [string, (text: string) => void] {
  const prompts = useStack(area)
  return [prompts?.[0].text ?? '', (text) => editPromptBuffer(area, text)]
}

export function clearSubmittedPrompt(area: Area, submitted: Readonly<Prompt> | undefined): boolean {
  if (!submitted || submitted !== promptBufferEntry(area)) {
    return false
  }
  clearPromptBuffer(area)
  return true
}

export function clearPromptBuffer(area: Area): void {
  // A successful send can finish after another request has already taken the active slot.
  const owner = owners.get(area)
  const entries = owner && useBuffers.getState().stacks.get(owner.scope)
  if (!owner || !entries) {
    return
  }
  if (entries[0].key === owner.key) {
    if (entries[0].text) {
      replace(owner.scope, [{ ...entries[0], text: '' }, ...entries.slice(1)])
    }
  } else {
    replace(
      owner.scope,
      entries.filter((entry) => entry.key !== owner.key)
    )
  }
}

export function useDraftQueue(area: Area) {
  return (
    useStack(area)
      ?.slice(1)
      .map(({ key, draft, draftOrigin }) => ({
        key,
        incoming: draft !== undefined,
        origin: draftOrigin
      })) ?? []
  )
}

export function changeQueuedDraft(area: Area, key: string, action: 'restore' | 'discard') {
  const owner = owners.get(area)
  const stack = owner && useBuffers.getState().stacks.get(owner.scope)
  if (!owner || !stack || stack[0].key !== owner.key || key === owner.key) {
    return
  }
  const selected = stack.find((entry) => entry.key === key)
  if (!selected) {
    return
  }
  if (action === 'discard') {
    replace(
      owner.scope,
      stack.filter((entry) => entry.key !== key)
    )
    return
  }
  const { draft, draftOrigin, draftKey } = selected
  replace(owner.scope, activate(selected, stack))
  updateArea(area.id, { draft, draftOrigin, draftKey })
}
