import { everyWay, tr } from '@aibo/words'

/** What stands where something private was. */
export const hidden = () => tr('[hidden]')
export const wasHidden = (text: string) => everyWay('[hidden]').some((mark) => text.includes(mark))
