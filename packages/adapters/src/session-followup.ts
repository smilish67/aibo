// Only direct follow-ups carry the session from an open report. Both the
// composer and Core must recognise the same request, even across line breaks.
export function sessionFollowUp(input: string) {
  const text = input.trim().replace(/^(?:아이보|아마데우스|크리스)(?:야|아)?[,\s]+/u, '')
  if (text.length > 160) return
  // Recognise a direct follow-up, never quoted content in a material or prompt.
  const value = text.replace(/[.!?？]+$/u, '').replace(/\s+/gu, '')
  const lead = value.replace(
    /^(?:우리|저희)?(?:어제|오늘|지난번|방금|아까|이전|최근|마지막)?(?:우리|저희)?(?:하던거|하던|맡긴|이걸로|이자료로|이보고서로|이결과로|이|그)?(?:작업|세션|일|거)?(?:은|는|이|가|을|를)?(?=어디까지|진행상황|진척상황|이어서|계속|다시이어서)/u,
    ''
  )
  if (lead === value && /^(?:진행|진척)상황/u.test(value)) return
  const status =
    /^(?:어디까지(?:했지|했어|했더라|됐지|됐어|진행됐어|진행했지|진행됐나요|했나요|됐나요)|(?:진행상황|진척상황)(?:알려줘|보여줘|어때|이어때)?)$/u.test(
      lead
    )
  if (
    !status &&
    !/^(?:이어서|계속|다시이어서)(?:진행|검토|교정|분석|조사|정리|작업)?해(?:줘|주세요|줄래|줘요)?$/u.test(
      lead
    )
  )
    return
  return { kind: status ? ('status' as const) : ('resume' as const), instruction: text, value }
}
