export class SurfaceError extends Error {}

export function changed(): never {
  throw new SurfaceError('대상이나 화면이 바뀌었습니다. 다시 읽고 확인해 주세요.')
}

export function denied(): never {
  throw new SurfaceError('개인정보나 민감한 동작이 포함될 수 있어 중지했습니다.')
}

export function ensureActive(signal: AbortSignal): void {
  if (signal.aborted) throw new SurfaceError('이 작업은 이미 닫혔습니다.')
}

const obscured =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufffd]/
const personal =
  /(?:password|passcode|passwd|credentials?|api[-_ ]?key|private[-_ ]?key|access[-_ ]?key|token|bearer|secret|session[-_ ]?id|authorization|authenticat|account[-_ ]?(?:name|number)|credit[-_ ]?card|bank[-_ ]?account|one[-_ ]?time[-_ ]?(?:code|password)|\botp\b|비밀(?:번호|키)|암호|인증(?:번호|코드|키)|개인키|보안코드|주민(?:등록)?번호|카드번호|계좌번호|パスワード|暗証番号|银行卡|密码)/iu
const opaque =
  /(?:[a-z\d+_.-]{1,128}@[\w.-]{1,255}\.\w{2,}|(?:\d[ -]?){9,}|[a-z0-9_\-]{36,}|[a-f\d]{24,}|\b(?:sk|ghp|xox[baprs])[-_][\w-]{8,})/iu
const dangerous =
  /(?:^|[^\p{L}\d])(?:sign[-_ ]?(?:in|up|out)|log[-_ ]?(?:in|out)|auth|oauth\d*|reset|register|admin|accounts?|profile|settings|manage|mail|billing|purchase|checkout|payments?|pay|banking|orders?|cart|buy|subscribe|unsubscribe|delete|remove|destroy|logout|callback|approve|transfer|confirm|download|upload|share|send|execute|run|redirect|revoke|wallet|security|connect|install|inbox|dashboard)(?:$|[^\p{L}\d])|로그인|로그아웃|회원가입|결제|주문|송금|구매|계정|탈퇴|해지|삭제|전송|실행|은행|보안설정|다운로드/iu

export function isPrivate(value: string): boolean {
  const normalized = value.normalize('NFKC')
  return obscured.test(normalized) || personal.test(normalized) || opaque.test(normalized)
}

export function isRestricted(value: string): boolean {
  return isPrivate(value) || dangerous.test(value.normalize('NFKC'))
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) changed()
  return value as Record<string, unknown>
}

export function string(value: unknown, max = 200): string {
  if (typeof value !== 'string' || !value || value.length > max) changed()
  return value
}
