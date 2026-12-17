import { analyzePitch } from './pitch.js'

export function classifyMicFrame({ hz, rms, muted, clipped }) {
  if (muted || clipped) return 'uncertain'
  if (hz !== null) return rms >= 0.004 ? 'voiced' : 'uncertain'
  return rms < 0.003 ? 'silent' : 'uncertain'
}

export function audioConstraints(deviceId) {
  return {
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
  }
}

export function buildAudioInputOptions(devices = []) {
  const inputs = Array.from(devices ?? []).filter((device) => device?.kind === 'audioinput')
  const defaultDevice = inputs.find((device) => device.deviceId === 'default')
  const options = [{ value: '', label: defaultDevice?.label || 'Default input' }]
  const seen = new Set(['', 'default'])
  let unnamed = 0

  for (const device of inputs) {
    if (!device.deviceId || seen.has(device.deviceId)) continue
    seen.add(device.deviceId)
    options.push({
      value: device.deviceId,
      label: device.label || `Microphone ${++unnamed}`,
    })
  }
  return options
}

export async function listAudioInputs() {
  if (!navigator.mediaDevices?.enumerateDevices) return buildAudioInputOptions([])
  try {
    return buildAudioInputOptions(await navigator.mediaDevices.enumerateDevices())
  } catch {
    return buildAudioInputOptions([])
  }
}

export function microphoneErrorMessage(error, deviceId) {
  if (error?.name === 'NotAllowedError') {
    return 'Microphone permission was denied. Allow access in your browser and try again.'
  }
  if (error?.name === 'OverconstrainedError' || (error?.name === 'NotFoundError' && deviceId)) {
    return 'The selected audio input is unavailable. Choose another input and try again.'
  }
  if (error?.name === 'NotFoundError') {
    return 'No microphone was found. Connect one and try again.'
  }
  return error?.message ?? 'Could not access the microphone.'
}

function requestMicrophone(signal, deviceId) {
  signal?.throwIfAborted()
  const request = navigator.mediaDevices.getUserMedia({
    audio: audioConstraints(deviceId),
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

export async function openMicrophone(onFrame, onLost, signal, { deviceId } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone access requires localhost or a secure connection.')
  }

  const stream = await requestMicrophone(signal, deviceId)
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
