import type { Module } from '../contract.ts'
import { installAreas } from './areas.ts'
import { installTabs } from './tabs.ts'
import { installBoard } from './board.ts'
import { installFiles } from './files.ts'
import { installDocuments } from './documents.ts'

export const installDesk: Module = async (ctx) => {
  installAreas(ctx)
  installTabs(ctx)
  installBoard(ctx)
  installFiles(ctx)
  installDocuments(ctx)
}
