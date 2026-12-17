// Analysis runs at about 24 kHz: enough resolution for high notes (one period
// of C6 is ~20 samples here instead of ~11), and the low-pass below keeps the
// extra bandwidth from adding noise. Mains hum (50/60 Hz and harmonics) is
// notched out before it can be mistaken for a low voice.
const ANALYSIS_TARGET_RATE = 24000
const LOWPASS_HZ = 5500
const HUM_NOTCHES_HZ = [60, 120]

function biquad(type, frequency, q, rate) {
  const w = 2 * Math.PI * frequency / rate
  const alpha = Math.sin(w) / (2 * q)
  const cos = Math.cos(w)
  const a0 = 1 + alpha
  let b0, b1, b2
  if (type === 'notch') {
    b0 = 1
    b1 = -2 * cos
    b2 = 1
  } else {
    b0 = (1 - cos) / 2
    b1 = 1 - cos
    b2 = (1 - cos) / 2
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: -2 * cos / a0, a2: (1 - alpha) / a0 }
}

function makeFilter(rate) {
  const sections = [
    ...HUM_NOTCHES_HZ.map((frequency) => biquad('notch', frequency, 10, rate)),
    biquad('lowpass', LOWPASS_HZ, Math.SQRT1_2, rate),
    biquad('lowpass', LOWPASS_HZ, Math.SQRT1_2, rate),
  ].map((coefficients) => ({ ...coefficients, x1: 0, x2: 0, y1: 0, y2: 0 }))

  return (input) => {
    let value = input
    for (const section of sections) {
      const output = section.b0 * value + section.b1 * section.x1 + section.b2 * section.x2
        - section.a1 * section.y1 - section.a2 * section.y2
      section.x2 = section.x1
      section.x1 = value
      section.y2 = section.y1
      section.y1 = output
      value = output
    }
    return value
  }
}

class PitchInputProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.decimation = Math.max(1, Math.round(sampleRate / ANALYSIS_TARGET_RATE))
    this.analysisRate = sampleRate / this.decimation
    this.filter = makeFilter(sampleRate)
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
      this.clipped ||= Math.abs(sample) >= 0.98
      this.sum += this.filter(sample)
      this.count++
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
