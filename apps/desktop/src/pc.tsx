import { createContext, useContext, type ReactNode } from 'react'
import { FolderOpen, X } from 'lucide-react'
import type { StudioPage } from '@aibo/client'
import type { DesktopStatus, FolderSelection } from '@aibo/protocol'
import { tr } from '@aibo/words'
import { useHost } from './shared'

// What every part of the window may ask about this PC. It is read and changed in machine.tsx.

declare global {
  interface Window {
    aiboPC?: {
      pickDirectory: (purpose?: 'voice' | 'model') => Promise<FolderSelection | null>
      revealArea: (workspace: string, project: string, area: string) => Promise<boolean>
      revealLibrary: (type: 'characters' | 'voices' | 'memory', workspaceId?: string) => Promise<boolean>
      /** One of the few pages of the web the app itself points to, in the person's own browser. */
      openPage?: (name: 'tailscale' | 'tailscale-dns' | 'agy' | 'codex' | StudioPage) => Promise<boolean>
    }
  }
}
export type SettingsPage = 'brain' | 'agents' | 'appearance' | 'voice' | 'phone' | 'language'
export type Controller = {
  /** The settings, while they are open. */
  dialog?: ReactNode
  /** What was chosen a moment ago is in here already. */
  status?: DesktopStatus
  /** The agent Aibo talks through by now, for whoever has to get ready for it. */
  engine?: string
  open: (page?: SettingsPage) => void
}
export const PC = createContext<Controller>({ open: () => {} })
export const usePC = () => useContext(PC)

export function HostSelect({ value, change }: { value: string; change: (id: string) => void }) {
  const list = usePC().status?.machines ?? []
  return (
    <label>
      {tr('Where it runs')}
      <select value={value} onChange={(e) => change(e.target.value)}>
        {list.map((h) => (
          <option key={h.id} value={h.id}>
            {h.name}
          </option>
        ))}
        {!list.some((h) => h.id === value) && (
          <option disabled value={value}>
            {tr("{value} · can't connect", { value })}
          </option>
        )}
      </select>
    </label>
  )
}
export function FolderPicker({
  value,
  change
}: {
  value?: FolderSelection
  change: (v?: FolderSelection) => void
}) {
  const { notify } = useHost()
  if (!window.aiboPC) return null
  return (
    <div className="d-row">
      <button
        type="button"
        className="d-grow"
        onClick={() =>
          void window
            .aiboPC!.pickDirectory()
            .then((v) => {
              if (v) change(v)
            })
            .catch(() => notify(tr("Couldn't choose the folder.")))
        }
      >
        <FolderOpen />
        <span className="d-truncate" title={value?.path}>
          {value?.path ?? tr('Connect an existing folder or Git repository')}
        </span>
      </button>
      {value && (
        <button type="button" title={tr('Clear selection')} onClick={() => change()}>
          <X />
        </button>
      )}
    </div>
  )
}
