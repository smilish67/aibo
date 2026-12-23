import type { SVGProps } from 'react'

type Props = SVGProps<SVGSVGElement>
/** Three bars, as many of them lit as the work presses. */
const bars = (lit: number) =>
  function Level(props: Props) {
    return (
      <svg viewBox="0 0 16 16" fill="currentColor" stroke="none" aria-hidden="true" {...props}>
        {[5, 8, 11].map((height, i) => (
          <rect
            key={height}
            x={1.5 + i * 4.7}
            y={13.5 - height}
            width={3.4}
            height={height}
            rx={1}
            opacity={i < lit ? 1 : 0.28}
          />
        ))}
      </svg>
    )
  }
function Urgent(props: Props) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" stroke="none" aria-hidden="true" {...props}>
      <path
        fillRule="evenodd"
        d="M4.500 1.500h7a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3zM7.150 4.300h1.700l-.2 4.700h-1.300zM8 10.100a.95.95 0 1 1 0 1.900.95.950 0 0 1 0-1.900z"
      />
    </svg>
  )
}
function None(props: Props) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" stroke="none" aria-hidden="true" {...props}>
      {[1.5, 6.2, 10.9].map((x) => (
        <rect key={x} x={x} y={7.25} width={3.4} height={1.6} rx={0.8} opacity={0.7} />
      ))}
    </svg>
  )
}
export const levels = { urgent: Urgent, high: bars(3), medium: bars(2), low: bars(1), none: None }
