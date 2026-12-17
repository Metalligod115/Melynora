const MAX_DURATION_DIFFERENCE = 0.25
const DRIFT_CORRECTION_THRESHOLD = 0.08
const DRIFT_CORRECTION_INTERVAL = 500
const HAVE_CURRENT_DATA = 2
// The audio element reports its position in coarse steps. Between reports the
// displayed playhead advances with frame time and eases toward the audio clock;
// a gap this large is a seek or stall, so it snaps instead.
const CLOCK_SNAP_SECONDS = 0.1
const CLOCK_CORRECTION = 0.15

// Pure helper: next displayed time given the previous { time, timestamp }
// (or null after a seek), the audio clock reading, and the frame timestamp.
export function followClock(previous, audioTime, timestamp, rate = 1) {
  if (!previous) return { time: audioTime, timestamp }
  const elapsed = Math.max(0, (timestamp - previous.timestamp) / 1000)
  const predicted = previous.time + elapsed * rate
  const error = audioTime - predicted
  const time = Math.abs(error) > CLOCK_SNAP_SECONDS ? audioTime : predicted + error * CLOCK_CORRECTION
  return { time, timestamp }
}

function loadTrack(audio, url, label, signal) {
  return new Promise((resolve, reject) => {
    const unlisten = () => {
      audio.removeEventListener('loadedmetadata', loaded)
      audio.removeEventListener('error', failed)
      signal.removeEventListener('abort', cancelled)
    }
    const loaded = () => {
      unlisten()
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) {
        reject(new Error(`${label} has no playable duration.`))
        return
      }
      resolve()
    }
    const failed = () => {
      unlisten()
      reject(new Error(`${label} could not be opened. Try a supported audio file.`))
    }
    const cancelled = () => {
      unlisten()
      reject(signal.reason)
    }

    audio.addEventListener('loadedmetadata', loaded)
    audio.addEventListener('error', failed)
    signal.addEventListener('abort', cancelled)
    audio.src = url
    audio.load()
  })
}

export function createTransport(mainAudio, leadAudio, { onTick, onRepetition, onEnd, onError, signal }) {
  const tracks = [mainAudio, leadAudio]
  const preservesPitch = tracks.every((track) => 'preservesPitch' in track)
  for (const track of tracks) {
    track.preload = 'auto'
    if ('preservesPitch' in track) track.preservesPitch = true
  }

  let urls = []
  let pendingLoad = null
  let duration = 0
  let rate = 1
  let masterVolume = 1
  let leadVolume = 1
  let loop = null
  let playing = false
  let pendingPlay = null
  let animationFrame = 0
  let clock = null
  let lastCorrection = -Infinity
  const rateMeasurements = new Map()

  function position() {
    return duration ? mainAudio.currentTime : 0
  }

  function activeTracks() {
    return urls.length === 2 ? tracks : [mainAudio]
  }

  function pause() {
    playing = false
    pendingPlay = null
    clock = null
    cancelAnimationFrame(animationFrame)
    animationFrame = 0
    for (const track of activeTracks()) track.pause()
    onTick(position())
  }

  function clear() {
    pendingLoad?.abort()
    pendingLoad = null
    duration = 0
    pause()
    loop = null
    lastCorrection = -Infinity
    rateMeasurements.clear()
    for (const track of tracks) {
      if (!track.hasAttribute('src')) continue
      track.removeAttribute('src')
      track.load()
    }
    for (const url of urls) URL.revokeObjectURL(url)
    urls = []
  }

  async function load(songBlob, leadBlob) {
    clear()
    const controller = new AbortController()
    pendingLoad = controller
    try {
      urls.push(URL.createObjectURL(songBlob))
      if (leadBlob) urls.push(URL.createObjectURL(leadBlob))
      await Promise.all(activeTracks().map((track, index) => (
        loadTrack(track, urls[index], index ? 'The lead vocal file' : 'The song file', controller.signal)
      )))
      controller.signal.throwIfAborted()
      if (leadBlob && Math.abs(mainAudio.duration - leadAudio.duration) > MAX_DURATION_DIFFERENCE) {
        throw new Error('The song and lead vocal need the same duration. Export both from the same start and end points.')
      }
      duration = mainAudio.duration
      pendingLoad = null
      setRate(rate)
      onTick(position())
    } catch (error) {
      if (pendingLoad === controller) clear()
      throw error
    }
  }

  function seek(time) {
    if (!duration || !Number.isFinite(time)) return
    const nextPosition = Math.max(0, Math.min(time, duration))
    for (const track of activeTracks()) {
      track.currentTime = Math.min(nextPosition, track.duration)
    }
    clock = null
    onTick(nextPosition)
    if (playing && !pendingPlay && activeTracks().some((track) => (
      track.paused && nextPosition < track.duration
    ))) {
      startTracks().catch(() => onError('Playback could not restart after seeking.'))
    }
  }

  function setLoop(nextLoop) {
    if (!nextLoop) {
      loop = null
      return
    }
    const start = Math.max(0, nextLoop.start)
    const end = Math.min(duration, nextLoop.end)
    const firstPosition = Math.max(0, start - nextLoop.leadIn)
    if (!Number.isFinite(firstPosition) || firstPosition > start || !(end > start)) {
      loop = null
      return
    }
    loop = { start, end, firstPosition }
    if (playing && isOutsideLoop(position())) seek(firstPosition)
  }

  function isOutsideLoop(time) {
    return loop && (time < loop.firstPosition || time >= loop.end)
  }

  function setRate(nextRate) {
    if (!Number.isFinite(nextRate) || nextRate <= 0) return
    rate = nextRate
    for (const track of tracks) {
      track.defaultPlaybackRate = rate
      track.playbackRate = rate
    }
  }

  function clampVolume(volume) {
    return Number.isFinite(volume) ? Math.max(0, Math.min(volume, 1)) : null
  }

  function applyVolumes() {
    mainAudio.volume = masterVolume
    leadAudio.volume = masterVolume * leadVolume
  }

  function setLeadVolume(volume) {
    const next = clampVolume(volume)
    if (next === null) return
    leadVolume = next
    applyVolumes()
  }

  function setMasterVolume(volume) {
    const next = clampVolume(volume)
    if (next === null) return
    masterVolume = next
    applyVolumes()
  }

  function measurements() {
    if (!rateMeasurements.has(rate)) {
      rateMeasurements.set(rate, {
        driftSamples: 0,
        totalAbsoluteDriftMs: 0,
        maxAbsoluteDriftMs: 0,
        corrections: 0,
        repetitions: 0,
        totalLoopOvershootMs: 0,
        maxLoopOvershootMs: 0,
      })
    }
    return rateMeasurements.get(rate)
  }

  function metrics() {
    return {
      preservesPitch,
      rates: Array.from(rateMeasurements, ([rate, measurement]) => ({
        rate,
        driftSamples: measurement.driftSamples,
        meanAbsoluteDriftMs: measurement.driftSamples
          ? measurement.totalAbsoluteDriftMs / measurement.driftSamples : null,
        maxAbsoluteDriftMs: measurement.driftSamples ? measurement.maxAbsoluteDriftMs : null,
        corrections: measurement.corrections,
        repetitions: measurement.repetitions,
        meanLoopOvershootMs: measurement.repetitions
          ? measurement.totalLoopOvershootMs / measurement.repetitions : null,
        maxLoopOvershootMs: measurement.repetitions ? measurement.maxLoopOvershootMs : null,
      })),
    }
  }

  function measureDrift(time, timestamp) {
    if (urls.length !== 2 || leadAudio.paused || leadAudio.seeking || mainAudio.paused) return
    if (mainAudio.readyState < HAVE_CURRENT_DATA || leadAudio.readyState < HAVE_CURRENT_DATA) return
    const drift = Math.abs(leadAudio.currentTime - time)
    const measurement = measurements()
    measurement.driftSamples += 1
    measurement.totalAbsoluteDriftMs += drift * 1000
    measurement.maxAbsoluteDriftMs = Math.max(measurement.maxAbsoluteDriftMs, drift * 1000)
    if (drift > DRIFT_CORRECTION_THRESHOLD && timestamp - lastCorrection >= DRIFT_CORRECTION_INTERVAL) {
      if (time >= leadAudio.duration) return
      leadAudio.currentTime = time
      lastCorrection = timestamp
      measurement.corrections += 1
    }
  }

  function repeat(time) {
    const currentLoop = loop
    const overshoot = Math.max(0, time - currentLoop.end) * 1000
    const measurement = measurements()
    measurement.repetitions += 1
    measurement.totalLoopOvershootMs += overshoot
    measurement.maxLoopOvershootMs = Math.max(measurement.maxLoopOvershootMs, overshoot)
    onRepetition()
    if (playing && loop === currentLoop) {
      seek(currentLoop.firstPosition)
    }
  }

  function update(timestamp) {
    animationFrame = 0
    if (!playing) return
    const time = position()
    if (!mainAudio.seeking) {
      if (loop && time >= loop.end) {
        repeat(time)
      } else {
        measureDrift(time, timestamp)
        clock = followClock(clock, time, timestamp, rate)
        onTick(clock.time)
      }
    }
    if (playing && !pendingPlay && !animationFrame) animationFrame = requestAnimationFrame(update)
  }

  function playbackError(message) {
    if (!playing) return
    pause()
    onError(message)
  }

  function startTracks() {
    const start = Promise.all(activeTracks().map(async (track) => track.play())).then(() => {
      if (pendingPlay !== start) return
      pendingPlay = null
      if (!animationFrame) animationFrame = requestAnimationFrame(update)
    }, (error) => {
      if (pendingPlay !== start) return
      pause()
      throw error
    })
    pendingPlay = start
    return start
  }

  async function play() {
    if (!duration) throw new Error('Prepare a song before starting playback.')
    if (playing) return pendingPlay
    if (isOutsideLoop(position())) seek(loop.firstPosition)
    if (position() >= duration) seek(0)
    playing = true
    await startTracks()
  }

  mainAudio.addEventListener('seeked', () => {
    if (duration) onTick(position())
  }, { signal })
  mainAudio.addEventListener('ended', () => {
    if (!playing || !mainAudio.ended) return
    if (loop && position() >= loop.end) {
      repeat(position())
      return
    }
    pause()
    onEnd()
  }, { signal })
  for (const track of tracks) {
    track.addEventListener('error', () => {
      playbackError(track === leadAudio ? 'The lead vocal could not be played.' : 'The song could not be played.')
    }, { signal })
  }

  return {
    load,
    play,
    pause,
    seek,
    setLoop,
    setRate,
    setLeadVolume,
    setMasterVolume,
    position,
    isPlaying: () => playing,
    metrics,
    clear,
    get duration() { return duration },
  }
}
