import { contextBridge, ipcRenderer } from 'electron'
import {
  gestureButtons,
  observeDock,
  prepareComposer,
  reactToTouch,
  syncComposer
} from './amadeus-dock'
import { observeHandoffs } from './amadeus-handoff'
import {
  activityNames,
  channels,
  companionHtml,
  companionTabs,
  maxDraftLength,
  maxReplyLength,
  restingFace,
  type CompanionGesture,
  type CompanionTab,
  type FaceState,
  type GuestAction,
  type Placement
} from '../shared/aibo/companion'

const element = (id: string): HTMLElement | null => document.getElementById(id)
const gesture = (kind: string, value?: number): void =>
  ipcRenderer.send(channels.gesture, kind, value)
const input = (): HTMLInputElement | HTMLTextAreaElement | null =>
  document.querySelector<HTMLInputElement | HTMLTextAreaElement>('#text')
let placement: Placement = 'attached'
let activity: FaceState['activity'] = 'idle'
let dragging: number | undefined
let published = ''
let latest: HTMLElement | null = null
let ready = false
let expectingReply = false
let htmlRevision = 0
let idleConfirmed = false

function replyText(): string {
  if (!latest?.isConnected) {
    return ''
  }
  // Keep source cards, buttons and other conversations out of the bridge.
  return [...latest.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE)
    .map((n) => n.textContent)
    .join('')
}

function checkReply(): void {
  if (expectingReply && latest?.isConnected && companionHtml(replyText())) {
    htmlRevision++
    expectingReply = false
  }
}

function activeTab(): CompanionTab | null {
  if (element('notebook')?.hidden !== false) {
    return null
  }
  const tab = document.querySelector<HTMLElement>('[data-tab][aria-pressed="true"]')?.dataset.tab
  return companionTabs.find((value) => value === tab) ?? null
}

function currentFace(): FaceState {
  const canvas = element('avatar')
  const model = canvas?.dataset.renderer
  return {
    ...restingFace,
    kind:
      element('avatar-error')?.hidden === false
        ? 'unavailable'
        : ready && (model === 'live2d' || model === 'vrm')
          ? model
          : 'pending',
    activity,
    calling: element('call')?.getAttribute('aria-pressed') === 'true',
    tab: activeTab(),
    sound: element('audio')?.getAttribute('aria-pressed') === 'true',
    hasReply: Boolean(latest?.isConnected),
    htmlRevision,
    hasDraft: Boolean(input()?.value || element('room-pending')?.hidden === false)
  }
}

function preview(name: CompanionGesture): boolean {
  const button = idleConfirmed && gestureButtons(currentFace()).get(name)
  if (!button) {
    return false
  }
  button.click()
  return true
}

function reflect(): void {
  syncComposer()
  const face = currentFace()
  face.gestures = idleConfirmed ? [...gestureButtons(face).keys()] : []
  const key = JSON.stringify(face)
  if (key === published) {
    return
  }
  published = key
  ipcRenderer.send(channels.feedback, face)
}
function endDrag(): void {
  if (dragging != null) {
    gesture('end')
  }
  dragging = undefined
}
function click(id: string): void {
  const el = element(id)
  if (!el || el.matches(':disabled')) {
    throw new Error('Unavailable control')
  }
  el.click()
}
function openTab(tab: CompanionTab): void {
  const target = document.querySelector<HTMLButtonElement>(`[data-tab="${tab}"]`)
  if (!target) {
    throw new Error('Unavailable tab')
  }
  if (activeTab() !== tab) {
    target.click()
  }
  if (element('notebook')?.hidden) {
    click('notes')
  }
}
function handle(action: GuestAction): string {
  switch (action.kind) {
    case 'layout': {
      endDrag()
      placement = action.placement
      document.documentElement.dataset.aibo = placement
      document.documentElement.dataset.aiboTheme = action.dark ? 'dark' : 'light'
      syncComposer()
      break
    }
    case 'tab':
      openTab(action.tab)
      break
    case 'previewGesture':
      if (!preview(action.gesture)) {
        reflect()
        throw new Error('Gesture unavailable')
      }
      break
    case 'collapse':
      if (activeTab()) {
        click('notes')
      }
      break
    case 'compose':
      openTab('chat')
      input()?.focus()
      break
    case 'draft': {
      const el = input()
      if (!el || !action.text.trim()) {
        throw new Error('Missing draft or composer')
      }
      const text = el.value ? `${el.value}\n${action.text}` : action.text
      if (el instanceof HTMLInputElement && /[\r\n]/.test(text)) {
        throw new Error('Multiline composer unavailable')
      }
      if (
        text.length > Math.min(maxDraftLength, el.maxLength > 0 ? el.maxLength : maxDraftLength)
      ) {
        return 'full'
      }
      openTab('chat')
      el.value = text
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
      break
    }
    case 'voice':
      click('call')
      break
    case 'sound':
      click('audio')
      break
    case 'stop':
      click('stop')
      break
    case 'files':
      openTab('chat')
      click('room-pick')
      break
    case 'reply': {
      const text = replyText()
      if (!text || text.length > maxReplyLength) {
        throw new Error('Reply unavailable or too large')
      }
      return text
    }
  }
  reflect()
  return ''
}
if (process.isMainFrame) {
  // The installation uses deferred module scripts. Adapt the field before
  // those modules bind their focus and form handlers.
  document.addEventListener('readystatechange', () => {
    if (document.readyState === 'interactive') {
      prepareComposer()
    }
  })
  reactToTouch(preview)
  contextBridge.exposeInMainWorld('amadeusDesktop', {
    requestMicrophone: () => ipcRenderer.invoke(channels.microphone),
    openSource: (url: unknown) => ipcRenderer.invoke(channels.source, url),
    minimize: () => gesture('minimize'),
    close: () => gesture('close'),
    setScale: (value: number) => gesture('scale', value)
  })
  ipcRenderer.on(channels.request, (_e, id: number, action: GuestAction) => {
    try {
      ipcRenderer.send(channels.response, id, true, handle(action))
    } catch {
      ipcRenderer.send(channels.response, id, false, '')
    }
  })
  window.addEventListener('amadeus-avatar-ready', () => {
    ready = true
    reflect()
  })
  window.addEventListener('amadeus-state', (event) => {
    const next: unknown = event instanceof CustomEvent ? event.detail : undefined
    idleConfirmed = next === 'idle'
    activity = activityNames.find((value) => value === next) ?? 'idle'
    if (activity === 'idle' || activity === 'ready') {
      checkReply()
    }
    reflect()
  })
  window.addEventListener(
    'submit',
    (event) => {
      if (event.target === element('composer')) {
        expectingReply = true
        latest = null
        reflect()
      }
    },
    true
  )
  window.addEventListener('amadeus-message', () => {
    const row = element('messages')?.lastElementChild
    if (
      expectingReply &&
      !latest &&
      row instanceof HTMLElement &&
      row.matches('.message.assistant')
    ) {
      latest = row
    }
    checkReply()
    reflect()
  })
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      document.body.classList.add('room-native')
      const messages = element('messages')
      if (messages) {
        const stop = observeHandoffs(messages, (text) =>
          ipcRenderer.send(channels.guestHandoff, text)
        )
        window.addEventListener('pagehide', stop, { once: true })
      }
      observeDock(reflect)
      window.addEventListener('pointerdown', (event) => {
        if (
          placement !== 'floating' ||
          !event.isTrusted ||
          event.button !== 0 ||
          !event.isPrimary ||
          !(event.target instanceof HTMLElement) ||
          !event.target.matches('[data-character]')
        ) {
          return
        }
        event.target.setPointerCapture(event.pointerId)
        dragging = event.pointerId
        gesture('begin')
      })
      window.addEventListener('pointermove', (event) => {
        if (dragging !== event.pointerId || !event.isTrusted) {
          return
        }
        if ((event.buttons & 1) === 0) {
          endDrag()
        } else {
          gesture('move')
        }
      })
      for (const event of ['pointerup', 'lostpointercapture', 'pointercancel', 'blur']) {
        window.addEventListener(event, endDrag)
      }
      reflect()
    },
    { once: true }
  )
}
