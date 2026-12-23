/**
 * Copyright (c) 2023-present Plane Software, Inc. and contributors
 * SPDX-License-Identifier: AGPL-3.0-only
 * See the LICENSE file for details.
 * Adapted by Aibo contributors on 2026-12-18. Retain Plane cell navigation, support native pickers and the Space key. Render Aibo fields.
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/hooks/use-table-keyboard-navigation.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/spreadsheet/spreadsheet-table.tsx
 * https://github.com/makeplane/plane/blob/488355438d88a82de8a806e7e19c5eef295124df/apps/web/components/issues/issue-layouts/spreadsheet/issue-row.tsx
 */
import { tr } from '@aibo/words'
import { usePlane } from './context.tsx'
import { Property, Actions } from './properties.tsx'
import { propNames } from './model.ts'
import { OpenRow } from './list.tsx'
import { QuickAdd } from './create.tsx'
export const useTableKeyboardNavigation = () => {
  const getPreviousRow = (element: HTMLElement) => {
    const previousRow = element.closest('tr')?.previousSibling

    if (previousRow) return previousRow
    //if previous row does not exist in the parent check the row with the header of the table
    return element.closest('tbody')?.previousSibling?.childNodes?.[0]
  }

  const getNextRow = (element: HTMLElement) => {
    const nextRow = element.closest('tr')?.nextSibling

    if (nextRow) return nextRow
    //if next row does not exist in the parent check the row with the body of the table
    return element.closest('thead')?.nextSibling?.childNodes?.[0]
  }

  const handleKeyBoardNavigation = function (e: React.KeyboardEvent<HTMLTableElement>) {
    const element = e.target as HTMLElement

    if (!(element?.tagName === 'TD' || element?.tagName === 'TH')) return

    let c: HTMLElement | null = null
    if (e.key == 'ArrowRight') {
      // Right Arrow
      c = element.nextSibling as HTMLElement
    } else if (e.key == 'ArrowLeft') {
      // Left Arrow
      c = element.previousSibling as HTMLElement
    } else if (e.key == 'ArrowUp') {
      // Up Arrow
      const index = Array.prototype.indexOf.call(element?.parentNode?.childNodes || [], element)
      const prevRow = getPreviousRow(element)

      c = prevRow?.childNodes?.[index] as HTMLElement
    } else if (e.key == 'ArrowDown') {
      // Down Arrow
      const index = Array.prototype.indexOf.call(element?.parentNode?.childNodes || [], element)
      const nextRow = getNextRow(element)

      c = nextRow?.childNodes[index] as HTMLElement
    } else if (e.key == 'Enter' || e.key === ' ') {
      e.preventDefault()
      const control = element.querySelector<HTMLElement>('select:enabled,input:enabled,button:enabled')
      control?.focus()
      if (control instanceof HTMLSelectElement || control instanceof HTMLInputElement) {
        try {
          control.showPicker()
        } catch {
          control.click()
        }
      } else control?.click()
      return
    }

    if (!c) return

    e.preventDefault()
    c?.focus()
    c?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  return handleKeyBoardNavigation
}

export function Sheet() {
  const { rows, view, selected } = usePlane()
  const navigate = useTableKeyboardNavigation()
  const columns = view.properties.filter((k) => k !== 'key')
  return (
    <div className="aw-scroll">
      <table className="pl-sheet" onKeyDown={navigate}>
        <thead>
          <tr>
            <th tabIndex={0}>{tr('Issues')}</th>
            {columns.map((k) => (
              <th key={k} tabIndex={0}>
                {propNames[k]}
              </th>
            ))}
            <th tabIndex={0}>{tr('Actions')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} data-issue={row.id} data-selected={selected === row.id}>
              <td tabIndex={0}>
                <OpenRow row={row} />
              </td>
              {columns.map((name) => (
                <td tabIndex={0} key={name}>
                  <Property row={row} name={name} detail />
                </td>
              ))}
              <td tabIndex={0}>
                <Actions row={row} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <QuickAdd />
    </div>
  )
}
