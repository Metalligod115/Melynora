import { analyzePitch } from './pitch.js'

export function classifyMicFrame({ hz, rms, muted, clipped }) {
  if (muted || clipped) return 'uncertain'
  if (hz !== null) return rms >= 0.004 ? 'voiced' : 'uncertain'
  return rms < 0.003 ? 'silent' : 'uncertain'
}

function requestMicrophone(signal) {
  signal?.throwIfAborted()
  const request = navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  })
  if (!signal) return request

  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    request.then((stream) => {
      signal.removeEventListener('abort', abort)
      if (signal.aborted) {
        for (const track of stream.getTracks()) track.stop()
        reject(signal.reason)
        return
      }
      resolve(stream)
    }, (error) => {
      signal.removeEventListener('abort', abort)
      reject(error)
    })
  })
}

export async function openMicrophone(onFrame, onLost, signal) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone access requires localhost or a secure connection.')
  }

  const stream = await requestMicrophone(signal)
  const tracks = stream.getAudioTracks()
  let context
  let source
  let worklet
  let silentOutput
  let closed = false

  function close() {
    if (closed) return
    closed = true
    signal?.removeEventListener('abort', close)
    for (const track of tracks) {
      track.removeEventListener('ended', deviceLost)
      track.stop()
    }
    if (worklet) {
      worklet.port.onmessage = null
      worklet.port.close()
      worklet.removeEventListener('processorerror', processorFailed)
      worklet.disconnect()
    }
    source?.disconnect()
    silentOutput?.disconnect()
    if (context && context.state !== 'closed') void context.close().catch(() => {})
  }

  function deviceLost() {
    close()
    onLost?.('The microphone disconnected. Enable it again to continue.')
  }

  function processorFailed() {
    close()
    onLost?.('Microphone analysis stopped. Enable the microphone again to continue.')
  }

  signal?.addEventListener('abort', close, { once: true })
  try {
    signal?.throwIfAborted()
    const track = tracks[0]
    if (!track || track.readyState === 'ended') throw new Error('The microphone has disconnected.')
    context = new AudioContext({ latencyHint: 'interactive' })
    await Promise.all([
      context.audioWorklet.addModule(new URL('./mic-worklet.js', import.meta.url)),
      context.resume(),
    ])
    signal?.throwIfAborted()
    if (track.readyState === 'ended') throw new Error('The microphone has disconnected.')

    source = context.createMediaStreamSource(stream)
    worklet = new AudioWorkletNode(context, 'pitch-input', { channelCount: 1 })
    silentOutput = context.createGain()
    silentOutput.gain.value = 0
    source.connect(worklet).connect(silentOutput).connect(context.destination)

    for (const audioTrack of tracks) audioTrack.addEventListener('ended', deviceLost, { once: true })
    worklet.addEventListener('processorerror', processorFailed, { once: true })
    worklet.port.onmessage = ({ data }) => {
      if (closed) return
      const measurement = analyzePitch(data.samples, data.sampleRate)
      onFrame({
        ...measurement,
        muted: track.muted,
        clipped: measurement.clipped || data.clipped,
        delaySeconds: Math.max(0, context.currentTime - data.centerTime),
      })
    }
    return { close }
  } catch (error) {
    close()
    signal?.throwIfAborted()
    throw error
  }
}
