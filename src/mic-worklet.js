class PitchInputProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.decimation = Math.max(1, Math.round(sampleRate / 12000))
    this.analysisRate = sampleRate / this.decimation
    this.window = new Float32Array(Math.round(this.analysisRate * 0.064))
    this.clips = new Uint8Array(this.window.length)
    this.hopSize = Math.round(this.analysisRate * 0.024)
    this.writeIndex = 0
    this.totalSamples = 0
    this.sum = 0
    this.count = 0
    this.clipped = false
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel) return true

    for (let index = 0; index < channel.length; index++) {
      const sample = channel[index]
      this.sum += sample
      this.count++
      this.clipped ||= Math.abs(sample) >= 0.98
      if (this.count < this.decimation) continue

      this.window[this.writeIndex] = this.sum / this.count
      this.clips[this.writeIndex] = Number(this.clipped)
      this.writeIndex = (this.writeIndex + 1) % this.window.length
      this.totalSamples++
      this.sum = 0
      this.count = 0
      this.clipped = false

      const samplesSinceFull = this.totalSamples - this.window.length
      if (samplesSinceFull >= 0 && samplesSinceFull % this.hopSize === 0) {
        this.sendFrame(currentFrame + index + 1)
      }
    }

    return true
  }

  sendFrame(endFrame) {
    const samples = new Float32Array(this.window.length)
    samples.set(this.window.subarray(this.writeIndex))
    samples.set(this.window.subarray(0, this.writeIndex), this.window.length - this.writeIndex)
    this.port.postMessage({
      samples,
      sampleRate: this.analysisRate,
      centerTime: (endFrame - this.window.length * this.decimation / 2) / sampleRate,
      clipped: this.clips.includes(1),
    }, [samples.buffer])
  }
}

registerProcessor('pitch-input', PitchInputProcessor)
