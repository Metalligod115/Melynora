const SAMPLE_RATE = 24000
const BEAT_SECONDS = 60 / 96
const DURATION = 40 * BEAT_SECONDS
const TAU = 2 * Math.PI

const MELODY = [
  [3.5, 1.25, 64], [5, 0.75, 67], [6, 1.5, 69], [8, 1, 71], [9, 0.75, 67], [10, 1.5, 66],
  [13, 0.75, 62], [14, 1.75, 66], [16, 1, 69], [17, 1.25, 72], [18.5, 1, 71],
  [21, 0.75, 67], [22, 1.25, 71], [23.5, 1.25, 76], [25, 1, 74], [26, 0.75, 71], [27, 1, 67],
  [29, 1.5, 66], [31, 0.75, 69], [32, 1.5, 71], [34, 0.75, 67], [35, 1.25, 66], [37, 2, 64],
]

const CHORDS = [
  [52, 59, 62, 67], [48, 55, 59, 64], [43, 55, 59, 62], [50, 57, 62, 66], [45, 52, 55, 60],
  [52, 59, 66, 67], [48, 55, 59, 64], [50, 57, 62, 66], [52, 59, 62, 67], [52, 59, 64, 67],
]

function frequency(midi) {
  return 440 * 2 ** ((midi - 69) / 12)
}

function addLead(track, { start, end, hz }) {
  const firstSample = Math.round(start * SAMPLE_RATE)
  const length = Math.round(end * SAMPLE_RATE) - firstSample
  const radiansPerSample = TAU * hz / SAMPLE_RATE
  for (let index = 0; index < length; index++) {
    const time = index / SAMPLE_RATE
    const remaining = (length - index) / SAMPLE_RATE
    const envelope = Math.min(1, time / 0.035, remaining / 0.092)
    const phase = radiansPerSample * index
    const wave = Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.16 * Math.sin(3 * phase)
    track[firstSample + index] += 0.29 * envelope * wave
  }
}

function addPluck(track, startBeat, durationBeats, midi, volume) {
  const firstSample = Math.round(startBeat * BEAT_SECONDS * SAMPLE_RATE)
  const length = Math.min(Math.round(durationBeats * BEAT_SECONDS * SAMPLE_RATE), track.length - firstSample)
  const hz = frequency(midi)
  for (let index = 0; index < length; index++) {
    const time = index / SAMPLE_RATE
    const remaining = (length - index) / SAMPLE_RATE
    const envelope = Math.min(1, time / 0.012, remaining / 0.08) * Math.exp(-2.6 * time)
    const phase = TAU * hz * time
    const wave = Math.sin(phase) + 0.35 * Math.sin(2 * phase) + 0.10 * Math.sin(4 * phase)
    track[firstSample + index] += volume * envelope * wave
  }
}

function wav(samples) {
  const bytes = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(bytes)
  view.setUint32(0, 0x52494646) // RIFF
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x57415645) // WAVE
  view.setUint32(12, 0x666d7420) // fmt
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true)
  view.setUint32(24, SAMPLE_RATE, true)
  view.setUint32(28, SAMPLE_RATE * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x64617461) // data
  view.setUint32(40, samples.length * 2, true)

  for (let index = 0; index < samples.length; index++) {
    const clamped = Math.max(-1, Math.min(1, samples[index]))
    view.setInt16(44 + index * 2, Math.round(clamped * 32767), true)
  }
  return new Blob([bytes], { type: 'audio/wav' })
}

export function createDemo() {
  const song = new Float32Array(Math.round(DURATION * SAMPLE_RATE))
  const lead = new Float32Array(song.length)
  const notes = MELODY.map(([start, duration, midi]) => ({
    start: start * BEAT_SECONDS,
    end: (start + duration) * BEAT_SECONDS,
    hz: frequency(midi),
  }))

  CHORDS.forEach(([bass, low, middle, high], index) => {
    const bar = index * 4
    addPluck(song, bar, 2, bass, 0.19)
    addPluck(song, bar + 2, 2, bass, 0.13)
    addPluck(song, bar + 0.5, 1.5, low, 0.09)
    addPluck(song, bar + 1, 1.5, middle, 0.09)
    addPluck(song, bar + 2.5, 1.5, high, 0.09)
    addPluck(song, bar + 3, 1, middle, 0.075)
  })
  for (const note of notes) addLead(lead, note)

  return { title: 'Evening Light', song: wav(song), lead: wav(lead), notes }
}
