import { hidden } from './assistant/hidden.ts'

// Passwords, keys and codes are never passed on, written down or remembered. A secret is a value,
// not a word: "Password reset returns 500" and "토큰 만료 처리" are ordinary work. So only what looks
// like the value itself is taken out, and everything around it stays readable.

/** Keys that give themselves away by their shape. */
const shaped =
  /\b(?:gh[pousr]_|github_pat_|glpat-|npm_|hf_|AIza|ya29\.|xox[a-z]-|xapp-|[srp]k_(?:live|test)_)[\w.-]{12,}|\bsk-(?=[\w-]*\d)[\w-]{12,}|\b(?:AKIA|ASIA)[A-Z\d]{16}\b|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/giu
/** In an address: a password before the @, and tickets in the query. */
const inAddress =
  /(?<=[a-z]:\/\/[^\s/?#:@]{0,200}:)[^\s/?#@]+(?=@)|(?<=[a-z]:\/\/)[^\s/?#@:]{16,}(?=@)|(?<=[?&#](?:sig(?:nature)?|code|key|api_?key|(?:access_|refresh_|id_)?token|auth|session|secret|password|x-amz-(?:signature|security-token))=)(?!\[)[^&#\s"'<>]*[^&#\s"'<>)\].,;]/giu
/** What follows the kind of sign-in in the head of a request. */
const signIn =
  /(?<=authorization["']?[ \t]{0,8}[:=][ \t]{0,8}["']?(?:basic|bearer)[ \t]{1,8})[^\s"'<>]{6,}/giu
const cookies =
  /(?<=(?<![a-z])(?:set-)?cookie["']?[ \t]{0,8}[:=][ \t]{0,8}["']?)[\w.%-]+=[^\s;,"']+(?:;\s*[\w.%-]+(?:=[^\s;,"']*)?)*/giu

// Never send PEM key material, including a truncated final block, to a provider.
// Keep the parser linear on uploads containing many incomplete header lines.
function hideKeys(value: string) {
  const start = /-----BEGIN [A-Z0-9 -]{0,48}PRIVATE KEY-----/gi
  const end = /-----END [A-Z0-9 -]{0,48}PRIVATE KEY-----/gi
  let cursor = 0,
    output = ''
  for (let match = start.exec(value); match; match = start.exec(value)) {
    output += value.slice(cursor, match.index) + hidden()
    end.lastIndex = start.lastIndex
    if (!end.exec(value)) return output
    cursor = start.lastIndex = end.lastIndex
  }
  return output + value.slice(cursor)
}

/** As a word. It also turns up inside ids, which are hex digits, and there it means nothing. */
const twoSteps = '(?<![a-z\\d])2fa(?![a-z\\d])'
/** What a password or a code is called. */
const passwords =
  twoSteps +
  '|pass(?:word|wd|phrase|[-_ ]?code)|(?<![a-z])(?:pwd|pin(?:[-_ ]?code)?|otp)(?![a-z])|(?:verification|security|login|one[-_ ]?time)[-_ ]?code|비밀 ?번호|비번|패스워드|암호|(?:인증|확인|보안|접속) ?(?:번호|코드)|パスワード|パスコード|暗証(?:番号)?|認証(?:番号|コード)|確認コード|ワンタイム|密码|口令|验证码|校验码|动态码'
/** What a key is called. Plain numbers after it are amounts: a model has 4096 tokens. */
const keys =
  'secret|token|credential|(?:api|private|access|secret|client|signing|encryption)[-_ ]?key|authorization|bearer|비밀 ?키|인증 ?키|시크릿|토큰|認証キー|トークン|秘密鍵|令牌|密钥|私钥'
const named = new RegExp(
  `(?:(?<password>${passwords})|(?:${keys}))s?["'\`\\\\\\])}*]*` +
    `(?:(?<stated>[ \\t]*[:=：＝|]+>?[ \\t]*(?<next>\\r?\\n[ \\t]*)?)|(?:은|는|이|가|は|が|是|为)?[ \\t]+)` +
    `(?<quote>["'\`\\\\“‘(*]*)(?:(?:bearer|basic)[ \\t]+)?(?<value>(?:[^\\s"'\`“”‘’<>,;|\\\\]|\\\\(?!["']))+)`,
  'giu'
)
/** A number that counts or measures something, or a year. */
const counted =
  /^\s*(?:자|개|회|번|명|건|분|초|시간|일|월|년|원|달러|배|차|위|점|층|장|줄|%|％|퍼센트|文字|回|分|秒|時間|日|月|年|円|件|個|位|个|次|元|小时|天|条|characters?\b|chars?\b|digits?\b|letters?\b|times?\b|seconds?\b|minutes?\b|hours?\b|days?\b|tokens?\b|ms\b|s\b|k\b|kb\b|mb\b)/iu
// What stands after the name in code, in a table of fields or in a sentence about it.
const ordinary = new Set(
  'string text number boolean bool int integer varchar char uuid hash hashed bcrypt scrypt null none nil undefined true false any unknown void never object array required optional empty blank hidden masked redacted removed yes todo tbd default unchanged changed change reset expired expires invalid valid wrong missing input field label type value name secret token password username user email login header bearer basic jwt oauth plain encrypted'.split(
    ' '
  )
)
const expression =
  /^[\w$.?[\]]*\(|^[$%{[(@./~]|^[a-z_$][\w$]*(?:\??\.[a-z_$][\w$]*)+$|^[\w.-]+(?:\/[\w.-]+)+$|:\/\/|=$/iu
const reference =
  /^[A-Z][A-Z\d]{0,9}-\d+$|^v?\d+(?:[.:/-]\d+)+$|^(?:sha|aes|rsa|hmac|hs|rs|es|ps|md|pbkdf|argon|oauth|auth|base|utf|bcrypt|rfc|http|tls|ssl)-?\d+(?:[-.]\w+)*$/iu

function isSecret(value: string, name: string, password: boolean, stated: string | undefined) {
  const whole = value.normalize('NFKC').replace(/[\])}.,:!?。、*]+$/u, '')
  // What somebody could type into a password field, before a particle or a counter begins.
  const typed = /^[\x21-\x7e]+/.exec(whole)?.[0] ?? ''
  const rest = whole.slice(typed.length)
  if (/^\d+$/.test(typed)) return password && typed.length >= 4 && !counted.test(rest)
  if (!typed)
    return (
      !!stated &&
      password &&
      (/\d{3}/.test(whole) || (/\d/.test(whole) && /[!@#$%^&*=~]/.test(whole))) &&
      !/\d+\s*[자개회번명분초일년원位字文桁]/u.test(whole)
    )
  if (typed.length < 4 || expression.test(typed) || reference.test(typed)) return false
  if (typed.toLowerCase() === name.toLowerCase() || ordinary.has(typed.toLowerCase())) return false
  if (/\d/.test(typed) || /[!@#$%^&*+=~?]/.test(typed)) return true
  // Words joined by lines are a value where a value is stated, and one word is where nothing else
  // is said about it: in a settings file, or after "Password:" at the end of a line.
  if (/[-_]/.test(typed)) return !!stated || (password && !rest)
  if (!rest && name.toLowerCase() === 'bearer') return true
  // “비밀번호 hunterMoon” and the end of the line: capitals inside a word are how values look.
  if (!stated && !rest && /[a-z][A-Z]/.test(typed)) return true
  return !!stated && !rest && (stated === '=' || password)
}

/** Six digits by themselves are a code only next to a word that says so. Else they are money. */
const code = /(?<![\p{Nd}.-])(?:[0-9０-９][ \t.-]?){5}[0-9０-９](?![\p{Nd}]|[.-][\p{Nd}])/gu
const spoken = new RegExp(
  twoSteps +
    '|인증|(?:확인|보안|접속|입장|회의) ?(?:번호|코드)|일회용|otp|(?:verification|security|access|login|pass|one[- ]?time|meeting)[- ]?(?:code|id|number)|code (?:is|was)|認証|確認コード|会議番号|ワンタイム|验证|校验|动态|会议号',
  'iu'
)

const title = new RegExp(`^(?:(?<password>${passwords})|(?:${keys}))s?$`, 'iu')
/** In a table the name stands at the top of the column and the values below it. */
function hideColumns(text: string, mark: string) {
  if (!/[\t|,]/.test(text)) return text
  let columns: { at: number; name: string; password: boolean }[] = []
  let sign = ''
  let width = 0
  return text
    .split('\n')
    .map((line) => {
      const by = line.includes('\t') ? '\t' : line.includes('|') ? '|' : line.includes(',') ? ',' : ''
      const cells = by ? line.split(by) : []
      if (cells.length < 2 || cells.length > 512) {
        columns = []
        return line
      }
      const names = cells.flatMap((cell, at) => {
        const found = cell.length < 60 && title.exec(cell.replace(/["'*`]/g, '').trim())
        return found ? [{ at, name: cell.trim(), password: !!found.groups!.password }] : []
      })
      if (names.length) {
        columns = names
        sign = by
        width = cells.length
        return line
      }
      if (by !== sign || (by !== '\t' && cells.length !== width)) columns = []
      for (const { at, name, password } of columns) {
        const value = cells[at]?.replace(/["'*`]/g, '').trim()
        if (
          value &&
          !/\s/.test(value) &&
          !value.startsWith(mark) &&
          isSecret(value, name, password, '=')
        )
          cells[at] = cells[at].replace(value, () => mark)
      }
      return columns.length ? cells.join(by) : line
    })
    .join('\n')
}

/** The text without passwords, keys and codes. */
export function scrub(text: string) {
  const mark = hidden()
  const clean = hideColumns(
    hideKeys(text)
      .replace(inAddress, mark)
      .replace(shaped, mark)
      .replace(signIn, mark)
      .replace(cookies, mark),
    mark
  )
  // Nothing but six digits is a code that somebody passed on.
  if (new RegExp('^\\s*' + code.source + '\\s*$', 'u').test(clean)) return mark
  let output = ''
  let cursor = 0
  named.lastIndex = 0
  for (let match = named.exec(clean); match; match = named.exec(clean)) {
    const { password, stated, next, quote } = match.groups!
    let { value } = match.groups!
    const start = match.index + match[0].length - value.length
    const name = /^[\p{L}\p{N}]+/u.exec(match[0])?.[0] ?? ''
    const after = clean.slice(start + value.length, start + value.length + 40)
    const last = !/[^\s"'`)\]},;]/.test(after.split('\n', 1)[0])
    // A line of its own below the name holds the value and nothing else.
    if (next && (!last || /[:：]$/.test(value))) {
      named.lastIndex = match.index + Math.max(1, name.length)
      continue
    }
    // Several words between quotes are one value.
    const within = stated && password && /["']$/.test(quote) ? quote.at(-1)! : ''
    const closing = within
      ? clean
          .slice(start, start + 200)
          .split('\n', 1)[0]
          .indexOf(within)
      : -1
    if (closing > value.length) {
      value = clean.slice(start, start + closing)
      named.lastIndex = start + closing + 1
    }
    if (
      !value.startsWith(mark) &&
      (value !== match.groups!.value ||
        (!counted.test(after) && isSecret(last ? value : value + '\u200b', name, !!password, stated)))
    ) {
      output += clean.slice(cursor, start) + mark
      cursor = start + value.length
    } else named.lastIndex = match.index + Math.max(1, name.length)
  }
  output += clean.slice(cursor)
  return output.replace(code, (digits, at: number) => {
    // With the first digit, so that a word that goes on into it is none.
    const before = output.slice(Math.max(0, at - 28), at + 1)
    const near = before.slice(Math.max(before.lastIndexOf('\n'), before.lastIndexOf('|')) + 1)
    return spoken.test(near) && !counted.test(output.slice(at + digits.length, at + digits.length + 12))
      ? mark
      : digits
  })
}
export const holdsSecret = (text: string) => scrub(text) !== text
