import assert from 'node:assert/strict'
import test from 'node:test'
import { createTransport } from '../src/transport.js'

class Media extends EventTarget {
  #time = 0
  src = ''
  paused = true
  ended = false
  seeking = false
  readyState = 4
  preservesPitch = false

  constructor(duration) {
    super()
    this.duration = duration
  }

  get currentTime() { return this.#time }
  set currentTime(time) {
    this.#time = time
    this.ended = false
  }

  hasAttribute(name) { return name === 'src' && Boolean(this.src) }
  removeAttribute() { this.src = '' }

  load() {
    this.currentTime = 0
    const url = this.src
    if (url) queueMicrotask(() => {
      if (this.src === url) this.dispatchEvent(new Event('loadedmetadata'))
    })
  }

  async play() { this.paused = false }
  pause() { this.paused = true }

  end() {
    this.currentTime = this.duration
    this.paused = true
    this.ended = true
    this.dispatchEvent(new Event('ended'))
  }
}

function setup(t, leadLength = 10) {
  const frames = new Map()
  let frameId = 0
  const originalRequest = globalThis.requestAnimationFrame
  const originalCancel = globalThis.cancelAnimationFrame
  globalThis.requestAnimationFrame = (callback) => {
    frames.set(++frameId, callback)
    return frameId
  }
  globalThis.cancelAnimationFrame = (id) => frames.delete(id)
  const song = new Media(10)
  const lead = new Media(leadLength)
  const events = []
  const transport = createTransport(song, lead, {
    onTick: (time) => events.push(['time', time]),
    onRepetition: () => events.push(['repetition', song.currentTime]),
    onEnd: () => events.push(['end', song.currentTime]),
    onError: (message) => events.push(['error', message]),
  })
  t.after(() => {
    transport.clear()
    globalThis.requestAnimationFrame = originalRequest
    globalThis.cancelAnimationFrame = originalCancel
  })
  function tick(timestamp = 1000) {
    const queued = [...frames]
    frames.clear()
    for (const [, callback] of queued) callback(timestamp)
  }
  return { song, lead, events, transport, tick }
}

test('loops a section with lead-in and tracks drift before correcting', async (t) => {
  const { transport, song, lead, events, tick } = setup(t)
  await transport.load(new Blob(), new Blob())
  transport.setLoop({ start: 3, end: 5, leadIn: 1 })
  transport.setRate(0.75)
  transport.setLeadVolume(0.4)
  await transport.play()
  assert.equal(song.currentTime, 2)
  assert.equal(lead.currentTime, 2)
  assert.equal(song.playbackRate, 0.75)
  assert.equal(lead.playbackRate, 0.75)
  assert.equal(lead.volume, 0.4)
  assert.ok(song.preservesPitch && lead.preservesPitch)

  song.currentTime = 4
  lead.currentTime = 4.1
  tick()
  assert.equal(lead.currentTime, 4)
  song.currentTime = 5.05
  tick(2000)
  assert.equal(song.currentTime, 2)
  assert.equal(lead.currentTime, 2)
  assert.deepEqual(events.slice(-2), [['repetition', 5.05], ['time', 2]])
  const [measurement] = transport.metrics().rates
  assert.equal(measurement.corrections, 1)
  assert.equal(Math.round(measurement.maxAbsoluteDriftMs), 100)
  assert.equal(measurement.repetitions, 1)
  assert.equal(Math.round(measurement.maxLoopOvershootMs), 50)
})

test('restarts both tracks when a loop ends at the end of the song', async (t) => {
  const { transport, song, lead, events } = setup(t, 9.75)
  await transport.load(new Blob(), new Blob())
  transport.setLoop({ start: 7, end: 10, leadIn: 1 })
  await transport.play()
  lead.end()
  song.end()
  assert.equal(song.currentTime, 6)
  assert.equal(lead.currentTime, 6)
  assert.equal(song.paused, false)
  assert.equal(lead.paused, false)
  assert.equal(events.filter(([event]) => event === 'end').length, 0)
  assert.equal(events.filter(([event]) => event === 'repetition').length, 1)
})

test('clears pending loads and rejects misaligned stems without leaving media URLs', async (t) => {
  const { transport, song, lead } = setup(t, 8)
  const load = transport.load(new Blob())
  transport.clear()
  await assert.rejects(load, { name: 'AbortError' })
  await assert.rejects(transport.load(new Blob(), new Blob()), /same duration/)
  assert.equal(song.src, '')
  assert.equal(lead.src, '')
  assert.equal(transport.duration, 0)
  await transport.load(new Blob())
  assert.equal(transport.duration, 10)
})

test('both tracks can be seeked back after the song finishes naturally', async (t) => {
  const { song, lead, events, transport } = setup(t)
  await transport.load(new Blob(), new Blob())
  await transport.play()
  song.currentTime = 9
  lead.currentTime = 9
  song.end()
  assert.equal(transport.isPlaying(), false)
  assert.equal(events.filter(([event]) => event === 'end').length, 1)

  transport.seek(0)
  assert.equal(song.currentTime, 0)
  assert.equal(lead.currentTime, 0)
  assert.equal(song.ended, false)
  assert.equal(transport.position(), 0)
  assert.deepEqual(events.at(-1), ['time', 0])

  transport.seek(2.5)
  assert.equal(song.currentTime, 2.5)
  assert.equal(lead.currentTime, 2.5)
})

test('ignores cancelled play rejections and reports natural end once', async (t) => {
  const { song, events, transport } = setup(t)
  await transport.load(new Blob())
  const originalPlay = song.play
  let reject
  song.play = () => new Promise((resolve, fail) => { reject = fail })
  const pendingPlay = transport.play()
  transport.pause()
  reject(new Error('Interrupted'))
  await pendingPlay
  assert.equal(transport.isPlaying(), false)

  song.play = originalPlay
  await transport.play()
  song.end()
  song.dispatchEvent(new Event('ended'))
  assert.equal(transport.isPlaying(), false)
  assert.equal(events.filter(([event]) => event === 'end').length, 1)
  assert.equal(events.filter(([event]) => event === 'error').length, 0)
})

test('overall volume scales both tracks and keeps the reference level relative to it', async (t) => {
  const { transport, song, lead } = setup(t)
  await transport.load(new Blob(), new Blob())
  transport.setLeadVolume(0.5)
  transport.setMasterVolume(0.8)
  assert.equal(song.volume, 0.8)
  assert.equal(lead.volume, 0.4)
  transport.setMasterVolume(2)
  assert.equal(song.volume, 1)
  assert.equal(lead.volume, 0.5)
  transport.setMasterVolume(Number.NaN)
  assert.equal(song.volume, 1)
})
