import type { Module } from '../contract.ts'
import { installNights } from './nights.ts'

export const installArcadia: Module = async (ctx) => installNights(ctx)
