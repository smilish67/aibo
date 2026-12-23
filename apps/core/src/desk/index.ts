import type { Module } from '../contract.ts'
import { installTrash } from './trash.ts'
import { installAreas } from './areas.ts'
import { installTabs } from './tabs.ts'
import { installBoard } from './board.ts'
import { installFiles } from './files.ts'
import { installDocuments } from './documents.ts'
import { installViews } from './views.ts'
import { installWindows } from './windows.ts'
import { installPages } from './pages.ts'

export const installDesk: Module = async (ctx) => {
  installAreas(ctx)
  installTabs(ctx)
  installBoard(ctx)
  installTrash(ctx)
  installFiles(ctx)
  installDocuments(ctx)
  installViews(ctx)
  installWindows(ctx)
  installPages(ctx)
}
