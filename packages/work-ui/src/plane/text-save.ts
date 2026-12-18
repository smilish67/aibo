import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { AiboClient } from '@aibo/protocol'
import { write } from '../shared.tsx'
import { validTitle, type Row } from './model.ts'
import { checkpoint, recover } from './recovery.ts'
import { usePlane } from './context.tsx'

type Field = 'title' | 'descriptionMd'
type Edit = { base: string; value: string }
type View = {
  edit?: Edit
  busy: boolean
  error?: 'conflict' | 'failed' | 'recovered'
  volatile?: boolean
}

// Keep a writer alive across navigation while it is draining. New views of
// the same field subscribe to that writer rather than racing it.
const writers = new Map<string, Writer>()
class Writer {
  private listeners = new Set<() => void>()
  private timer?: ReturnType<typeof setTimeout>
  private state: View
  private composing = false
  private baseline: string
  constructor(
    private key: string,
    private client: AiboClient,
    private url: string,
    private field: Field,
    private deviceId: string,
    initial: string,
    private refresh: () => void
  ) {
    this.baseline = initial
    const saved = recover<Edit | null>(key, null)
    const edit =
      saved &&
      typeof saved.value === 'string' &&
      typeof saved.base === 'string' &&
      saved.value !== initial
        ? saved
        : undefined
    // A reload or lost response must never trigger an automatic replay.
    this.state = {
      busy: false,
      edit,
      error: edit ? (edit.base === initial ? 'recovered' : 'conflict') : undefined
    }
    if (saved && !edit) checkpoint(key, null)
  }
  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    writers.set(this.key, this)
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      if (!this.listeners.size) {
        void this.flush()
        this.release()
      }
    }
  }
  private release() {
    if (!this.listeners.size && !this.state.busy && writers.get(this.key) === this)
      writers.delete(this.key)
  }
  private set(state: View) {
    const durable = checkpoint(this.key, state.edit ?? null)
    this.state = { ...state, volatile: !!state.edit && !durable }
    for (const listener of this.listeners) listener()
  }
  private schedule() {
    clearTimeout(this.timer)
    if (!this.composing && !this.state.error && this.state.edit)
      this.timer = setTimeout(() => void this.flush(), 750)
  }
  compose = (active: boolean) => {
    this.composing = active
    this.schedule()
  }
  begin = (base: string) => {
    if (!this.state.edit) this.baseline = base
  }
  change = (value: string) => {
    const base = this.state.edit?.base ?? this.baseline
    const edit = value === base && !this.state.busy && !this.state.error ? undefined : { base, value }
    this.set({ edit, busy: this.state.busy, error: edit ? this.state.error : undefined })
    this.schedule()
  }
  discard = () => {
    if (this.state.busy) return
    clearTimeout(this.timer)
    this.set({ busy: false })
  }
  restore = (edit: Edit) => {
    if (!this.state.edit) this.set({ busy: false, edit, error: 'recovered' })
  }
  retry = (base: string) => {
    const { edit, busy } = this.state
    if (!edit || busy) return
    this.set({ busy: false, edit: { base, value: edit.value } })
    void this.flush()
  }
  flush = async () => {
    clearTimeout(this.timer)
    if (this.state.busy || this.state.error || this.composing) return
    while (this.state.edit && !this.composing) {
      const edit: Edit = this.state.edit
      if (this.field === 'title' && validTitle(edit.value)) break
      this.set({ busy: true, edit })
      try {
        const saved = await write<Row>(
          this.client,
          this.url,
          {
            [this.field]: edit.value,
            expected: { deviceId: this.deviceId, [this.field]: edit.base }
          },
          'PATCH'
        )
        const base = saved[this.field]
        this.baseline = base
        const latest = this.state.edit.value
        const next = latest === edit.value || latest === base ? undefined : { base, value: latest }
        this.set({ edit: next, busy: false })
        this.refresh()
      } catch (error) {
        this.set({
          busy: false,
          edit: this.state.edit,
          error: (error as { code?: string }).code === 'edit_conflict' ? 'conflict' : 'failed'
        })
        this.refresh()
        break
      }
    }
    this.release()
  }
}

export function useTextSave(row: Row, field: Field, disabled: boolean) {
  const c = usePlane()
  const key =
    'aibo.plane.text.' +
    JSON.stringify([
      c.p.userId,
      c.catalog.deviceId,
      c.p.workspaceId,
      row.projectId,
      row.id,
      field,
      disabled
    ])
  const writer = useMemo(
    () =>
      writers.get(key) ??
      new Writer(
        key,
        c.client,
        c.path + '/issues/' + row.id,
        field,
        c.catalog.deviceId,
        row[field],
        c.reload
      ),
    [key, c.client]
  )
  const view = useSyncExternalStore(writer.subscribe, writer.snapshot)
  useEffect(() => {
    if (!disabled && view.error === 'conflict') c.reload()
  }, [view.error, disabled])
  return { writer, ...view }
}
