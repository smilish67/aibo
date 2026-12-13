import { supportsGesture, type CompanionGesture, type FaceState } from '../shared/aibo/companion'

// The existing local application owns the composer, agent and microphone.
// Keep its form and listeners intact when exposing it below the performer.
export function prepareComposer(): void {
  const style = document.createElement('style')
  style.textContent = `
    :root[data-aibo-theme="dark"] { color-scheme: dark }
    :root[data-aibo-theme="light"] { color-scheme: light }
    :root[data-aibo="attached"] main > #composer {
      position: fixed;
      inset: auto 0.5rem 0.5rem;
      z-index: 1;
      display: flex;
      align-items: center;
      width: auto;
      pointer-events: auto;
    }
    :root[data-aibo="attached"] #notebook {
      max-inline-size: 100%;
      max-block-size: 100%;
      box-sizing: border-box;
    }
    #composer textarea#text {
      field-sizing: content;
      flex: 1;
      min-inline-size: 0;
      max-block-size: 6lh;
      resize: none;
      overflow-y: auto;
      font: inherit;
    }
  `
  document.head.append(style)
  const el = document.querySelector<HTMLInputElement>('input#text')
  if (!el || el.form?.id !== 'composer') {
    return
  }
  const box = document.createElement('textarea')
  for (const attr of el.attributes) {
    box.setAttribute(attr.name, attr.value)
  }
  box.rows = 1
  box.value = el.value
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      if (!e.repeat) {
        box.form?.requestSubmit()
      }
    }
  })
  el.replaceWith(box)
}
export function syncComposer(): void {
  const form = document.getElementById('composer')
  const notes = document.getElementById('notebook')
  const chat = document.getElementById('pane-chat')
  const main = document.querySelector('main')
  if (!form || !chat || !main || !notes) {
    return
  }
  const target = document.documentElement.dataset.aibo === 'attached' && notes.hidden ? main : chat
  if (target !== form.parentElement) {
    const active = form.contains(document.activeElement)
    target.append(form)
    if (active && target === main) {
      document.getElementById('text')?.focus({ preventScroll: true })
    }
  }
}

function unavailable(el: HTMLElement): boolean {
  const style = getComputedStyle(el)
  return (
    !!el.hidden ||
    el.matches(':disabled, [aria-disabled="true"], [aria-hidden="true"], [aria-busy="true"]') ||
    !!el.closest('[inert]') ||
    style.display === 'none' ||
    style.visibility !== 'visible'
  )
}

let playbackTimer: number | undefined

export function gestureButtons(face: FaceState): Map<CompanionGesture, HTMLButtonElement> {
  const buttons = new Map<CompanionGesture, HTMLButtonElement>()
  const avatar = document.getElementById('avatar')
  const call = document.getElementById('call')
  const stop = document.getElementById('stop')
  const controls = document.querySelector('#notebook #pane-together fieldset#gestures')
  if (
    playbackTimer !== undefined ||
    document.hidden ||
    document.body.dataset.pose !== 'idle' ||
    document.getElementById('state')?.dataset.active !== 'false' ||
    !avatar?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
    avatar.closest('[hidden], [aria-hidden="true"], [inert]') ||
    avatar.dataset.renderer !== face.kind ||
    !(call instanceof HTMLButtonElement) ||
    call.getAttribute('aria-pressed') !== 'false' ||
    call.matches(':disabled, [aria-busy="true"]') ||
    !(stop instanceof HTMLButtonElement) ||
    !stop.disabled ||
    !(controls instanceof HTMLFieldSetElement) ||
    unavailable(controls) ||
    Array.from(document.querySelectorAll('audio, video')).some(
      (el) => el instanceof HTMLMediaElement && !el.paused && !el.ended
    )
  ) {
    return buttons
  }
  // The notebook is normally closed. Only the performer's own enabled controls count.
  const seen = new Set<CompanionGesture>()
  for (const button of controls.children) {
    if (!(button instanceof HTMLButtonElement)) {
      continue
    }
    const id = button.dataset.gesture
    if (!supportsGesture(face, id)) {
      continue
    }
    if (seen.has(id)) {
      buttons.delete(id)
      continue
    }
    seen.add(id)
    if (!button.form && !unavailable(button)) {
      buttons.set(id, button)
    }
  }
  return buttons
}

// A tap cannot interrupt a turn or close an open work panel.
export function reactToTouch(preview: (name: CompanionGesture) => boolean): void {
  let down: PointerEvent | undefined
  let last = -Infinity
  let gesture = 0
  window.addEventListener('pointerdown', (e) => {
    down =
      e.isTrusted &&
      e.isPrimary &&
      e.button === 0 &&
      e.target instanceof HTMLElement &&
      e.target.matches('[data-character]')
        ? e
        : undefined
  })
  window.addEventListener('pointerup', (e) => {
    const start = down
    down = undefined
    if (
      !start ||
      !e.isTrusted ||
      e.pointerId !== start.pointerId ||
      Math.hypot(start.screenX - e.screenX, start.screenY - e.screenY) > 5 ||
      e.timeStamp - start.timeStamp > 600 ||
      e.timeStamp - last < 1800 ||
      document.getElementById('notebook')?.hidden !== true ||
      document.body.dataset.pose !== 'idle' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return
    }
    const sequence =
      document.getElementById('avatar')?.dataset.renderer === 'live2d'
        ? (['tilt', 'nod', 'tuck', 'doubleNod'] as const)
        : (['tilt', 'nod', 'wave'] as const)
    if (preview(sequence[gesture % sequence.length])) {
      gesture++
      last = e.timeStamp
    }
  })
}

export function observeDock(reflect: () => void): void {
  // The performer has no completion event. Cover its longest keyframe or held pose.
  window.addEventListener(
    'click',
    (event) => {
      if (!(event.target instanceof Element)) {
        return
      }
      const button = event.target.closest<HTMLButtonElement>(
        '#gestures > button[data-gesture], #reactions > button[data-reaction]'
      )
      if (!button) {
        return
      }
      const hold =
        document.getElementById('avatar')?.dataset.renderer === 'live2d' &&
        ['fold', 'relax', 'bow'].some((id) => id === button.dataset.gesture)
      window.clearTimeout(playbackTimer)
      playbackTimer = window.setTimeout(
        () => {
          playbackTimer = undefined
          reflect()
        },
        hold ? 4000 : 3200
      )
      reflect()
    },
    true
  )
  const observer = new MutationObserver(() => reflect())
  const controls = document.getElementById('gestures')
  if (controls) {
    observer.observe(controls, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'form']
    })
  }
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: [
      'data-renderer',
      'data-pose',
      'data-gesture',
      'data-active',
      'hidden',
      'disabled',
      'inert',
      'aria-pressed',
      'aria-disabled',
      'aria-busy',
      'aria-hidden'
    ]
  })
  document.addEventListener('visibilitychange', reflect)
  for (const event of ['play', 'pause', 'ended', 'emptied']) {
    document.addEventListener(event, reflect, true)
  }
  window.addEventListener('input', reflect)
  window.addEventListener('amadeus-tab', reflect)
  window.addEventListener('amadeus-call', reflect)
}
