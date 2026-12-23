/** The sign of Aibo: two strokes that lean on each other, the character for a person.
    The light one is whoever works here, the one in her colour is Aibo. */
export function Mark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        stroke="none"
        fill="currentColor"
        d="M12.1 3.1c1.300.1 2.200 1.200 2 2.500-.9 6.300-3.700 11.700-8.300 15.600-1 .8-2.400.7-3.200-.3-.7-1-.6-2.300.4-3.100C6.700 14.600 8.900 10.200 9.600 5c.2-1.200 1.300-2 2.500-1.900z"
      />
      <path
        stroke="none"
        fill="var(--aibo)"
        d="M14.600 10.200c1.200-.4 2.500.2 3 1.300 1 2.500 2.300 4.500 4 6.200.9.9.9 2.300 0 3.200-.9.9-2.300.9-3.200 0-2.200-2.200-3.900-4.800-5.100-7.700-.5-1.200.1-2.500 1.300-3z"
      />
    </svg>
  )
}
