// Follow a 60 Hz timeline instead of measuring from the last rendered frame.
// At 90 Hz the display supplies alternating one- and two-vsync intervals.
export class AnimationClock {
  private due: number | undefined
  private last: number | undefined
  private readonly interval = 1000 / 60
  reset() {
    this.due = undefined
    this.last = undefined
  }
  tick(time: number) {
    if (
      this.due === undefined ||
      time - this.due > this.interval * 3 ||
      (this.last !== undefined && time < this.last)
    ) {
      this.due = time
    }
    if (time + 0.75 < this.due) return 0
    this.due += this.interval
    // Skip deadlines already missed, never squeeze catch-up renders together.
    if (this.due < time - 0.75)
      this.due += (Math.floor((time - 0.75 - this.due) / this.interval) + 1) * this.interval
    const elapsed = this.last === undefined ? this.interval : Math.min(90, time - this.last)
    this.last = time
    return elapsed
  }
}
