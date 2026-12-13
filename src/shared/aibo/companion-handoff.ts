import { containsSecretLike } from '../crash-reporting/crash-report-redaction'

const privateTerms =
  /비밀|비번|암호|패스워드|토큰|시크릿|인증\s*(?:번호|코드|키)|개인\s*키|주민\s*(?:번호|등록)|계좌|카드\s*번호|(?:api|ssh|access|private|secret)[ _-]*(?:키|key)|password|passwd|passphrase|secret|token|credential|authorization|bearer|cookie|\b(?:otp|pin|pwd)\b/iu
const privateValues =
  /[=\\<>]|\S@|https?:|[a-z0-9_+/-]{24}|(?:\d[ -]?){6}|(?:sk-|gh[pousr]_|xox[baprse]-)\w+/iu
const korean =
  /(?:^|[ ,，])@?([\p{L}\p{N}_-]{1,32})(?:에게|한테) *(?:[\p{L}\p{N}_.-]+ +){0,8}(?:맡겨|넘겨|부탁해)(?: *(?:줘|주세요|줘요))?[.!。！]?$/u
const english = /^(?:please +)?delegate +\S.* +to +@?[\p{L}\p{N}_-]{1,32}[.!]?$/iu

// Reject the entire draft before crossing the guest boundary. Truncation could change intent.
export function handoffRequest(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 1000 || /[\p{C}\p{Zl}\p{Zp}]/u.test(value)) {
    return
  }
  const text = value.trim()
  const normalized = text.normalize('NFKC')
  if (
    privateTerms.test(normalized) ||
    privateValues.test(normalized) ||
    containsSecretLike(normalized)
  ) {
    return
  }
  if (/^\/aibo +\S/iu.test(text)) {
    return text
  }
  if (/[“”‘’"'\x60:;?？]|[.!。！](?: |[.!。！])/u.test(text)) {
    return
  }
  const recipient = korean.exec(text)?.[1]
  if (
    english.test(text) ||
    (recipient && !/^(?:나|저|우리|너|네|누구|아무|자기)$/u.test(recipient))
  ) {
    return text
  }
  return undefined
}
