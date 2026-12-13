import { parse as parseDomain } from 'tldts'
import { maxDraftLength } from '../../../../../shared/aibo/companion'
import { isHttpDefaultLocalHostname } from '../../../../../shared/browser/navigation/http-default-local-host'
import {
  containsSecretLike,
  redactSecretLike
} from '../../../../../shared/crash-reporting/crash-report-redaction'

// Format characters include bidi overrides, isolates and direction marks.
const unsafe = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const localAliases =
  /(?:^|\.)(?:nip\.io|sslip\.io|localtest\.me|lvh\.me|local\.gd|localhost\.direct|vcap\.me)$/

// This checks the spelling of the citation only. A listed suffix cannot prove where DNS points.
function clipOrigin(pageUrl: string): string | undefined {
  // Reject ambiguous input before URL can normalize empty userinfo, escapes or extra slashes.
  if (
    !/^https:\/\/[^/?#:@%\\\s]+(?::[1-9]\d{0,4})?(?=[/?#]|$)/i.test(pageUrl) ||
    unsafe.test(pageUrl)
  ) {
    return
  }
  let url: URL
  try {
    url = new URL(pageUrl)
  } catch {
    return
  }
  // Validate and display the browser's ASCII form of internationalized domain names.
  const host = url.hostname
  if (
    host.length > 253 ||
    !host.split('.').every((label) => dnsLabel.test(label)) ||
    isHttpDefaultLocalHostname(host) ||
    host.endsWith('.arpa') ||
    host.endsWith('.onion') ||
    localAliases.test(host) ||
    containsSecretLike(host)
  ) {
    return
  }
  const parsed = parseDomain(host, { allowPrivateDomains: false, extractHostname: false })
  if (!parsed.domain || parsed.isIcann !== true || parsed.isIp) {
    return
  }
  return url.origin
}

export function webClipContent(
  pageUrl: string,
  selectionText: string
): { origin: string; text: string } | undefined {
  if (typeof pageUrl !== 'string' || typeof selectionText !== 'string') {
    return
  }
  const text = selectionText.trim()
  if (!text || text.length > maxDraftLength) {
    return
  }
  // Keep normal line breaks, tabs and the joiners used in writing systems and emoji.
  const visible = selectionText.replace(/[\t\r\n\u200c\u200d]/gu, '')
  if (!visible.trim() || unsafe.test(visible) || redactSecretLike(text) !== text) {
    return
  }
  const origin = clipOrigin(pageUrl)
  return origin ? { origin, text } : undefined
}
