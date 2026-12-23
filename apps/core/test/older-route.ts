import type { Module } from '../src/contract.ts'
import { planner } from '../src/assistant/brain-tools.ts'
import { assistant, type AssistantTools } from '../src/assistant/index.ts'

/** The assistant with the planner that asks the model for one call of the app's own tools at a time,
 * for the tests that are about that route. A server with a model has the companion instead. */
export const olderRoute =
  (tools: AssistantTools = {}): Module =>
  async (ctx) =>
    assistant(tools, undefined, planner(ctx))(ctx)
