import { html, render, type TemplateResult } from 'lit'
import { BlockSelection, TextSelection, type BlockStdScope } from '@blocksuite/std'
import { GfxController } from '@blocksuite/std/gfx'
import { PresentTool } from '@blocksuite/affine/blocks/frame'
import { textFormatConfigs } from '@blocksuite/affine/inlines/preset'
import { SlashMenuExtension, type SlashMenuItem } from '@blocksuite/affine/widgets/slash-menu'
import {
  NotificationExtension,
  SidebarExtension,
  EditorSettingExtension,
  QuickSearchExtension
} from '@blocksuite/affine/shared/services'
import { signal } from '@preact/signals-core'
import { addBlockButton } from './add-block.ts'
import { localize } from './locale.ts'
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
  importFile: (file: File) => Promise<void>,
  report: (error: unknown) => void
) {
  const bar = document.createElement('div')
  bar.className = 'aibo-tools'
  bar.role = 'group'
  bar.ariaLabel = '편집 도구'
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
          input.ariaLabel = '링크 주소'
          const action = document.createElement('button')
          action.textContent = '링크 추가'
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
            if (root.isConnected) resolve({ externalUrl: input.value })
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
              ? '목차 열기'
              : item.key === 'notification-card-undo'
                ? '실행 취소'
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
  function reset() {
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
    const undo = button('실행 취소', store.undo, icon('M9 5 3 11l6 6 M3 11h10q8 0 8 8'), 'Ctrl+Z')
    const redo = button(
      '다시 실행',
      store.redo,
      icon('m15 5 6 6-6 6 M21 11H11q-8 0-8 8'),
      'Ctrl+Shift+Z'
    )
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
        const label =
          config.name === 'Code'
            ? '인라인 코드'
            : localize({ name: config.name, action() {} } satisfies SlashMenuItem).name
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
      for (const name of ['Table', 'Image', 'Attachment']) conversion(name)
    }
    const fill = document.createElement('span')
    bar.append(fill)
    const toggle = (key: string, name: string) => {
      const el = button(name, () => (panelKey === key ? closePanel() : openPanel(key)))
      el.dataset.panel = key
      el.ariaExpanded = 'false'
    }
    toggle('outline', '목차')
    if (mode === 'edgeless') {
      toggle('frame', '프레임')
      button(
        '발표',
        () => {
          closePanel()
          if (!store.getBlocksByFlavour('affine:frame').length) {
            notice('프레임을 먼저 추가하세요. F 키를 누르고 영역을 드래그하면 됩니다.')
            return
          }
          std.event.active = true
          std.get(GfxController).tool.setTool(PresentTool)
        },
        icon('M3 4h18v12H3z M12 16v4 M7 21l5-3 5 3 M10 7l5 3-5 3z')
      )
      button(
        '캔버스 단축키',
        () =>
          notice(
            'V 선택   H 이동   N 노트   T 텍스트   S 도형   C 연결선   P 펜   E 지우개   F 프레임   Alt+1 화면 맞춤',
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
          void importFile(file).catch((error) => {
            if (std.host.isConnected) {
              notice('파일을 가져올 수 없습니다.')
              report(error)
            }
          })
      }
      button('가져오기', () => input.click()).title = '본문에 Markdown, HTML 또는 텍스트 추가'
    }
    const update = () => updates.forEach((fn) => fn())
    const selection = std.selection.slots.changed.subscribe(update)
    const block = store.slots.blockUpdated.subscribe(update)
    update()
    cleanup = () => {
      history.unsubscribe()
      selection.unsubscribe()
      block.unsubscribe()
    }
  }
  return { bind, reset, extensions }
}
