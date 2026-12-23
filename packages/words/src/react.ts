import { createElement, Fragment, type ReactNode } from 'react'
import { pieces } from './index.ts'

/** tr() for a sentence with elements in its holes. */
export const rich = (text: string, values: Record<string, ReactNode>) =>
  createElement(Fragment, null, ...pieces(text, values))
