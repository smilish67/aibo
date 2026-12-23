import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { tr } from '@aibo/words'

type Props = { href?: string; title?: string; children: ReactNode; compact?: boolean }

// The native host restricts popups and external handoffs. A normal browser
// can still open the original link. This hint never authorizes navigation.
export function WebLink({ href, title, children, compact }: Props) {
  if (!href || !URL.canParse(href)) return <>{children}</>
  const url = new URL(href)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return <>{children}</>
  const native =
    document.documentElement.dataset.aiboEdition === 'local' || /\bElectron\//.test(navigator.userAgent)
  if (native && url.origin !== location.origin)
    return (
      <CopyAddress key={url.href} url={url} compact={compact}>
        {children}
      </CopyAddress>
    )
  return (
    <a
      href={href}
      title={title}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
    >
      {children}
    </a>
  )
}

function CopyAddress({ url, compact, children }: { url: URL; compact?: boolean; children: ReactNode }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'manual'>('idle')
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (status === 'manual') {
      if (document.activeElement === trigger.current) input.current?.select()
    } else if (status === 'copied') {
      const timer = setTimeout(() => setStatus('idle'), 2200)
      return () => clearTimeout(timer)
    }
  }, [status])
  const label = status === 'copied' ? tr('Copied') : tr('Copy address')
  const Icon = status === 'copied' ? Check : Copy
  return (
    <span className="aw-address" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        ref={trigger}
        title={label + ' · ' + url.href}
        aria-label={label + ' · ' + url.hostname}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url.href)
            setStatus('copied')
          } catch {
            if (status === 'manual') input.current?.select()
            setStatus('manual')
          }
        }}
      >
        {!compact && children}
        <span aria-live="polite">
          <Icon size={13} aria-hidden="true" />
          {!compact && label}
        </span>
      </button>
      {status === 'manual' && (
        <input
          aria-label={tr('Copy the web address yourself')}
          ref={input}
          readOnly
          value={url.href}
          title={tr('Select the address and press Ctrl+C or ⌘C to copy it.')}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={() => setStatus('idle')}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            e.preventDefault()
            e.stopPropagation()
            trigger.current?.focus()
          }}
        />
      )}
    </span>
  )
}
