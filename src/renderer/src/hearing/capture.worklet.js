// AudioWorklet module loaded from the packaged renderer origin. No audio is played back.
class HearingProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = new Float32Array(320)
    this.at = 0
    this.phase = 0
    this.integral = 0
  }

  process(inputs) {
    const samples = inputs[0]?.[0]
    if (!samples) return true
    // Integer clock integration also handles a 44.1 kHz or 48 kHz AudioContext fallback.
    for (let i = 0; i < samples.length; i++) {
      let remaining = 16000
      while (remaining > 0) {
        const span = Math.min(remaining, sampleRate - this.phase)
        this.integral += samples[i] * span
        this.phase += span
        remaining -= span
        if (this.phase === sampleRate) {
          this.frame[this.at++] = this.integral / sampleRate
          this.phase = this.integral = 0
          if (this.at === this.frame.length) {
            this.port.postMessage(this.frame, [this.frame.buffer])
            this.frame = new Float32Array(320)
            this.at = 0
          }
        }
      }
    }
    return true
  }
}

registerProcessor('aibo-hearing', HearingProcessor)
