import { html, render, type TemplateResult } from 'lit'
import { BlockSelection, TextSelection, type BlockStdScope } from '@blocksuite/std'
import { GfxController } from '@blocksuite/std/gfx'
import { PresentTool, type NavigatorMode } from '@blocksuite/affine/blocks/frame'
import { textFormatConfigs } from '@blocksuite/affine/inlines/preset'
import { SlashMenuExtension } from '@blocksuite/affine/widgets/slash-menu'
import {
  NotificationExtension,
  SidebarExtension,
  EditorSettingExtension,
  QuickSearchExtension
} from '@blocksuite/affine/shared/services'
import { signal } from '@preact/signals-core'
import { tr } from '@aibo/words'
import { keepUploadParagraph } from './attachments.ts'
import { arrangeTools } from './overflow.ts'
import { addBlockButton } from './add-block.ts'
import { webLink } from './url.ts'
import { labelFor } from './locale.ts'
import type { DocumentMode } from '../src/document-types.ts'

const icon = (d: string) =>
  html`<svg
    viewBox="0 0 24 24"
    width="18"
    height="18"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d=${d}></path>
  </svg>`

export function controls(
  root: HTMLElement,
  importFile: (file: File, isCurrentView: () => boolean) => Promise<void>,
  report: (error: unknown) => void
) {
  const bar = document.createElement('div')
  bar.className = 'aibo-tools'
  bar.role = 'toolbar'
  bar.setAttribute('aria-keyshortcuts', 'Alt+F10')
  bar.ariaLabel = tr('Editing tools')
  const panel = document.createElement('div')
  panel.className = 'aibo-panel'
  root.append(bar, panel)
  let active: BlockStdScope
  let panelKey: string | undefined
  let cleanup = () => {}
  let dismiss = () => {}
  function closePanel() {
    panel.replaceChildren()
    panelKey = undefined
    bar.querySelectorAll('[aria-expanded]').forEach((el) => el.setAttribute('aria-expanded', 'false'))
  }
  function present(mode?: NavigatorMode) {
    if (!active?.host.isConnected || root.closest('[hidden]')) return
    if (!active.store.getBlocksByFlavour('affine:frame').length) {
      notice(tr('Add a frame first. Press F and drag over an area.'))
      return
    }
    const gfx = active.get(GfxController)
    const cards = Array.from(
      panel.querySelectorAll<HTMLElement & { status: string; frame: { id: string } }>(
        'affine-frame-card'
      )
    )
    const startFrameId =
      cards.find((card) => card.status === 'selected')?.frame.id ?? gfx.selection.selectedElements[0]?.id
    closePanel()
    active.event.active = true
    const options = { mode, startFrameId }
    gfx.tool.setTool(PresentTool, options)
  }
  panel.addEventListener('aibo-present', (e) => present((e as CustomEvent<NavigatorMode>).detail))
  function openPanel(key = 'outline') {
    if (!root.isConnected || active.store.readonly) return
    closePanel()
    const frames = key === 'frame'
    const el = frames
      ? Object.assign(document.createElement('affine-frame-panel'), { host: active.host })
      : Object.assign(document.createElement('affine-outline-panel'), { editor: active.host })
    Object.assign(el, { fitPadding: [64, 320, 100, 60] })
    panel.append(el)
    panelKey = key
    bar.querySelector('[data-panel="' + key + '"]')?.setAttribute('aria-expanded', 'true')
  }
  function notice(title: string | TemplateResult, duration = 4000) {
    dismiss()
    const el = document.createElement('div')
    el.className = 'aibo-notice'
    el.role = 'status'
    render(title, el)
    root.append(el)
    const timer = duration ? window.setTimeout(() => dismiss(), duration) : 0
    dismiss = () => {
      clearTimeout(timer)
      el.remove()
    }
    return el
  }
  const extensions = [
    EditorSettingExtension({ setting$: signal({}) }),
    QuickSearchExtension({
      openQuickSearch: () =>
        new Promise((resolve) => {
          // Edgeless link tool. Accept explicit user input only and never embed a remote page.
          const form = document.createElement('form')
          const input = document.createElement('input')
          input.type = 'url'
          input.required = true
          input.pattern = 'https?://.+'
          input.placeholder = 'https://'
          input.ariaLabel = tr('Address of the link')
          const action = document.createElement('button')
          action.textContent = tr('Add link§web')
          form.append(input, action)
          const el = notice('', 0)
          el.append(form)
          const end = dismiss
          dismiss = () => {
            resolve(null)
            end()
          }
          input.onkeydown = (event) => {
            event.stopPropagation()
            if (event.key === 'Escape') dismiss()
          }
          form.onsubmit = (event) => {
            event.preventDefault()
            const url = webLink(input.value)
            if (!url) {
              input.setCustomValidity(tr('Enter the full http or https address of another site.'))
              input.reportValidity()
              input.oninput = () => input.setCustomValidity('')
              return
            }
            if (root.isConnected) resolve({ externalUrl: url })
            dismiss()
          }
          input.onblur = (event) => {
            if (!form.contains(event.relatedTarget as Node)) dismiss()
          }
          input.focus()
        })
    }),
    SidebarExtension({ open: openPanel, close: closePanel, getTabIds: () => ['outline', 'frame'] }),
    NotificationExtension({
      toast: (message, options) => {
        notice(message, options?.duration)
      },
      // No app-level destructive or doc-creation actions in this local scope.
      confirm: async () => false,
      prompt: async () => null,
      notify({ title, actions, duration, abort, onClose }) {
        const el = notice(title, duration)
        const close = dismiss
        let closed = false
        const finish = () => {
          if (closed) return
          closed = true
          close()
          onClose?.()
          abort?.removeEventListener('abort', finish)
        }
        dismiss = finish
        abort?.addEventListener('abort', finish, { once: true })
        for (const item of actions ?? []) {
          const action = document.createElement('button')
          action.type = 'button'
          render(
            item.key === 'view-in-toc'
              ? tr('Open contents')
              : item.key === 'notification-card-undo'
                ? tr('Undo')
                : item.label,
            action
          )
          action.onclick = () => {
            item.onClick()
            finish()
          }
          el.append(action)
        }
      }
    })
  ]
  // Keep each failed upload tied to the current document. Do not insert a
  // block or write its snapshot until the host has actually stored the bytes.
  const cancellations = new Set<() => void>()
  const uploads = document.createElement('div')
  uploads.className = 'aibo-uploads'
  root.append(uploads)
  // Return focus while the user still owns this row. Upload completion and
  // background dismissal must never move focus after navigation or another edit.
  function resumeEditing(row: HTMLElement, retry: boolean) {
    if (
      !row.contains(document.activeElement) ||
      row.closest('[hidden]') ||
      !active?.host.isConnected ||
      active.store.readonly
    )
      return
    const { host, selection } = active
    const body = host.querySelector<HTMLElement>('affine-page-root')
    const native = document.getSelection()
    if (!body?.isContentEditable || body.closest('editor-host') !== host || !native) return
    // A native range retained across blur can be newer than BlockSuite's
    // throttled selectionchange. Use the model only if that range is gone.
    const belongs = (node: Node | null) =>
      (node instanceof Element ? node : node?.parentElement)?.closest('editor-host') === host
    if (belongs(native.anchorNode) && belongs(native.focusNode)) {
      body.focus({ preventScroll: true })
    } else {
      const text = selection.find(TextSelection)
      const range = text && host.range?.textSelectionToRange(text)
      if (!range || !belongs(range.startContainer) || !belongs(range.endContainer)) return
      const { startContainer, startOffset, endContainer, endOffset } = range
      body.focus({ preventScroll: true })
      if (text.reverse) native.setBaseAndExtent(endContainer, endOffset, startContainer, startOffset)
      else native.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset)
    }
    if (retry && native.focusNode && native.isCollapsed) {
      const block = host.range?.getClosestBlock(native.focusNode)
      if (block) keepUploadParagraph(block.model)
    }
  }
  function retry(blob: Blob) {
    if (!root.isConnected || root.closest('[hidden]')) return
    return new Promise<boolean>((resolve) => {
      const row = document.createElement('div')
      row.role = 'group'
      const close = (choice: 'retry' | 'cancel' | 'dismiss') => {
        if (!cancellations.delete(dismissRow)) return
        try {
          if (choice !== 'dismiss') resumeEditing(row, choice === 'retry')
        } finally {
          row.remove()
          resolve(choice === 'retry')
        }
      }
      const dismissRow = () => close('dismiss')
      cancellations.add(dismissRow)
      const name = blob instanceof File ? blob.name : tr('Attached files')
      row.ariaLabel = tr("{name} wasn't saved", { name })
      row.onkeydown = (event) => {
        if (event.key !== 'Escape') {
          if (['Enter', ' ', 'Tab'].includes(event.key)) event.stopPropagation()
          return
        }
        event.preventDefault()
        event.stopPropagation()
        close('cancel')
      }
      render(
        html`<span role="alert" title=${name}>${tr('Not saved')} · ${name}</span>
          <button type="button" @click=${() => close('retry')}>${tr('Try again')}</button>
          <button type="button" @click=${() => close('cancel')}>${tr('Cancel')}</button>`,
        row
      )
      uploads.append(row)
    })
  }
  function dismissAttachmentRetries() {
    cancellations.forEach((cancel) => cancel())
  }
  function reset() {
    dismissAttachmentRetries()
    cleanup()
    dismiss()
    closePanel()
    bar.replaceChildren()
  }
  function bind(std: BlockStdScope, mode: DocumentMode) {
    active = std
    const { store } = std
    if (store.readonly) return
    const button = (label: string, action: () => void, svg?: TemplateResult, shortcut?: string) => {
      const el = document.createElement('button')
      el.type = 'button'
      el.title = shortcut ? label + ' (' + shortcut + ')' : label
      el.ariaLabel = label
      if (svg) render(svg, el)
      else el.textContent = label
      el.onmousedown = (event) => event.preventDefault()
      el.onclick = action
      bar.append(el)
      return el
    }
    const sep = () => bar.append(document.createElement('i'))
    const undo = button(tr('Undo'), store.undo, icon('M9 5 3 11l6 6 M3 11h10q8 0 8 8'), 'Ctrl+Z')
    const redo = button(tr('Redo'), store.redo, icon('m15 5 6 6-6 6 M21 11H11q-8 0-8 8'), 'Ctrl+Shift+Z')
    const updateHistory = () => {
      undo.disabled = !store.canUndo
      redo.disabled = !store.canRedo
    }
    const history = store.history.onUpdated.subscribe(updateHistory)
    updateHistory()
    const updates: (() => void)[] = []
    if (mode === 'page') {
      void addBlockButton(std).catch(report)
      const selected = () => std.selection.find(TextSelection) ?? std.selection.find(BlockSelection)
      const model = () => store.getModelById(selected()?.blockId ?? '')
      const config = std.get(SlashMenuExtension).config
      const first =
        store.root?.children.flatMap((note) => note.children).find((block) => !!block.text) ??
        store.root!
      const items = config.items
      const commands = typeof items === 'function' ? items({ std, model: first }) : items
      function conversion(name: string) {
        const entry = commands.find((item) => item.searchAlias?.includes(name))
        if (!entry || !('action' in entry)) return
        const action = () => {
          const block = model()
          if (block) entry.action({ model: block, std })
        }
        const btn = button(entry.name, action, entry.icon)
        updates.push(() => {
          const block = model()
          btn.disabled =
            !block ||
            !['affine:paragraph', 'affine:list', 'affine:code'].includes(block.flavour) ||
            entry.when?.({ model: block, std }) === false
        })
      }
      sep()
      for (const name of [
        'Text',
        'Heading 1',
        'Heading 2',
        'Bulleted List',
        'Numbered List',
        'To-do List',
        'Code Block'
      ])
        conversion(name)
      sep()
      for (const config of textFormatConfigs) {
        const label = labelFor(config.name)
        const btn = button(
          label,
          () => config.action(std.host),
          config.icon,
          config.hotkey?.replace('Mod-', 'Ctrl+').toUpperCase()
        )
        updates.push(() => {
          const block = model()
          btn.disabled =
            !block || block.flavour === 'affine:code' || config.textChecker?.(std.host) === false
          btn.ariaPressed = String(!btn.disabled && config.activeWhen(std.host))
        })
      }
      sep()
      for (const name of ['Table', 'Table View', 'Kanban View', 'Image', 'Attachment']) conversion(name)
    }
    const fill = document.createElement('span')
    bar.append(fill)
    const toggle = (key: string, name: string) => {
      const el = button(name, () => (panelKey === key ? closePanel() : openPanel(key)))
      el.dataset.panel = key
      el.ariaExpanded = 'false'
    }
    toggle('outline', tr('Contents'))
    if (mode === 'edgeless') {
      toggle('frame', tr('Frame'))
      button(tr('Present'), () => present(), icon('M3 4h18v12H3z M12 16v4 M7 21l5-3 5 3 M10 7l5 3-5 3z'))
      button(
        tr('Canvas shortcuts'),
        () =>
          notice(
            tr(
              'V select   H move   N note   T text   S shape   C connector   P pen   E eraser   F frame   Alt+1 fit to screen'
            ),
            8500
          ),
        icon(
          'M3 5h18v14H3z M6 9h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1 M6 12h.1m3.9 0h.1m3.9 0h.1m3.9 0h.1 M9 15h6'
        )
      )
    } else {
      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.md,.markdown,.html,.htm,.txt'
      input.onchange = () => {
        const file = input.files?.[0]
        input.value = ''
        if (file)
          void importFile(file, () => std.host.isConnected && !root.closest('[hidden]')).catch(
            (error) => {
              if (std.host.isConnected) {
                notice(tr("Can't bring in the file."))
                report(error)
              }
            }
          )
      }
      button(tr('Bring in'), () => input.click()).title = tr(
        'Add Markdown, HTML or text to the document'
      )
    }
    const update = () => updates.forEach((fn) => fn())
    const selection = std.selection.slots.changed.subscribe(update)
    const block = store.slots.blockUpdated.subscribe(update)
    update()
    const release = arrangeTools(bar, std.host)
    cleanup = () => {
      release()
      history.unsubscribe()
      selection.unsubscribe()
      block.unsubscribe()
    }
  }
  return { bind, reset, extensions, retry, dismissAttachmentRetries }
}
