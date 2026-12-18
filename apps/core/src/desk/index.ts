import type { Module } from '../contract.ts'
import { installTabs } from './tabs.ts'
import { installBoard } from './board.ts'
import { installFiles } from './files.ts'

export const installDesk: Module = async (ctx) => {
  installTabs(ctx)
  installBoard(ctx)
  installFiles(ctx)
}
