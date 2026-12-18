// Orca Mobile 4bc25c26e (MIT). This host exposes only the keys the Core relay accepts.
export const BRIDGE_TERMINAL_KEY_IDS = ['tab', 'arrowUp', 'arrowDown', 'ctrlC'] as const
export type BridgeTerminalKeyId = (typeof BRIDGE_TERMINAL_KEY_IDS)[number]
export type TerminalInput = { key: BridgeTerminalKeyId } | { text: string; enter: boolean }
