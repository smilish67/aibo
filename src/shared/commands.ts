/** The UI and the host must agree on commands that stay on this device.
 * An unsupported combination may need editing, never an implicit provider fallback. */
const reserved =
  /^\/(?:오늘|브리핑|하루|찾기|검색|찾아|할일|티켓|완료|지식|서재|도구|빈시간|시간잡기|열기|이동|활동|진행|설정|기억|일정|calendar|집중|메모|노트|도움|help|협업|작업|파일|정리|보관함|웹|브라우저|pc|컴퓨터|윈도우|프로젝트|코드|git)(?=\s|[:：]|$)/i
export const isDeskCommand = (input: string) => reserved.test(input.trimStart())
export const hasDeskCommand = (input: string) => input.split(/\r?\n/).some(isDeskCommand)
export const acceptsFiles = (input: string) => /^\/(?:협업|작업)(?:\s|$)/.test(input.trimStart())
export function commandConflict(input: string, withFiles: boolean) {
  if (!hasDeskCommand(input)) return
  if (!isDeskCommand(input))
    return '작업실 명령을 메시지 첫 줄에 적어 주세요. 모델에는 보내지 않았어요.'
  if (withFiles && !acceptsFiles(input))
    return '이 명령은 파일을 첨부하지 않고 사용해 주세요. 파일과 함께 일을 맡기려면 /협업을 쓰세요.'
}
/** Never turn an existing private draft into an ordinary model prompt by appending a command. */
export function combineDraft(body: string, extra: string, withFiles: boolean) {
  const exists = !!body.trim()
  if (!extra) return { value: body }
  if (isDeskCommand(extra)) {
    if (withFiles && !acceptsFiles(extra))
      return { error: '먼저 첨부를 빼고 다시 선택해 주세요. 작성하던 글은 그대로 두었어요.' }
    if (exists) {
      if (hasDeskCommand(body)) return { error: '작성 중인 명령을 먼저 마치거나 지워 주세요.' }
      if (
        !/^\/(?:서재|메모|노트|기억|할일|티켓|완료|찾기|빈시간|도구|일정|협업|작업|웹|설정)\s+$/.test(
          extra
        )
      )
        return { error: '현재 초안을 먼저 마치거나 새 대화에서 이 명령을 선택해 주세요.' }
      if (extra.length + body.length > 32000)
        return { error: '명령을 넣을 자리가 부족해요. 초안을 조금 줄여 주세요.' }
      return { value: extra + body.trimStart() }
    }
  }
  const value = exists ? body + (/\s$/.test(body) ? '' : '\n') + extra : extra
  if (value.length > 32000)
    return { error: '한 메시지에 32,000자까지 담을 수 있어요. 초안을 조금 줄여 주세요.' }
  return { value }
}
