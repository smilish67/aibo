import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

/** The small menu of a right click. */
export function PopupMenu({
  x,
  y,
  rows,
  close
}: {
  x: number
  y: number
  rows: [label: string, act: () => void][]
  close: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current!
    el.style.left = Math.min(x, innerWidth - el.offsetWidth - 8) + 'px'
    el.style.top = Math.min(y, innerHeight - el.offsetHeight - 8) + 'px'
    el.querySelector('button')?.focus()
  }, [])
  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close()
    document.addEventListener('pointerdown', away, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', away, true)
      window.removeEventListener('blur', close)
    }
  }, [])
  return createPortal(
    <div
      className="desktop-menu"
      role="menu"
      ref={box}
      onKeyDown={(e) => {
        const list = [...box.current!.querySelectorAll('button')]
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
        if (step)
          list[
            (list.indexOf(document.activeElement as HTMLButtonElement) + step + list.length) %
              list.length
          ]?.focus()
        else if (e.key === 'Escape') close()
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {rows.map(([label, act]) => (
        <button
          key={label}
          role="menuitem"
          onClick={() => {
            close()
            act()
          }}
        >
          {label}
        </button>
      ))}
    </div>,
    document.querySelector('.desktop') ?? document.body
  )
}
