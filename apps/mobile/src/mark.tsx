import { Mark as Sign } from '@aibo/client'

/** The sign of the app. Unless it is calm, something is being waited for. */
export function Mark({ calm }: { calm?: boolean }) {
  return <Sign className={calm ? 'mark' : 'mark mark-busy'} />
}
