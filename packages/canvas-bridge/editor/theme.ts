import { ColorScheme } from '@blocksuite/affine/model'
import { combinedLightCssVariables, combinedDarkCssVariables } from '@toeverything/theme'
import { signal } from '@preact/signals-core'
import css from './editor.css?inline'

export function installTheme(container: HTMLElement, root: HTMLElement, signalAbort: AbortSignal) {
  const theme = signal(ColorScheme.Dark)
  const style = document.createElement('style')
  root.append(style)
  const media = matchMedia('(prefers-color-scheme: dark)')
  let previous: boolean | undefined
  const sync = () => {
    const scheme =
      container.closest<HTMLElement>('[data-theme]')?.dataset.theme ??
      getComputedStyle(container).colorScheme
    const dark = scheme === 'dark' || (scheme !== 'light' && media.matches)
    if (previous === dark) return
    previous = dark
    theme.value = dark ? ColorScheme.Dark : ColorScheme.Light
    root.dataset.theme = theme.value
    const vars = dark ? combinedDarkCssVariables : combinedLightCssVariables
    const tokens = Object.entries(vars)
      .map(([name, value]) => name + ':' + value)
      .join(';')
    // Slash and formatting popovers are mounted directly in document.body.
    style.textContent =
      '.aibo-document:where([data-theme=' +
      theme.value +
      ']),body > .blocksuite-portal,body > div:has(affine-linked-doc-popover),body > :is(affine-slash-menu,inner-slash-menu,affine-portal,affine-tooltip,affine-menu,affine-toast){' +
      tokens +
      ';color-scheme:' +
      theme.value +
      '}' +
      css
  }
  sync()
  const observer = new MutationObserver(sync)
  for (let el: HTMLElement | null = container; el; el = el.parentElement)
    observer.observe(el, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] })
  media.addEventListener('change', sync, { signal: signalAbort })
  signalAbort.addEventListener('abort', () => observer.disconnect(), { once: true })
  return theme
}
