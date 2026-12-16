import assert from 'node:assert/strict'
import test from 'node:test'
import { createDemo } from '../src/demo.js'

async function readWav(blob) {
  const view = new DataView(await blob.arrayBuffer())
  assert.equal(view.getUint32(0), 0x52494646)
  assert.equal(view.getUint32(8), 0x57415645)
  assert.equal(view.getUint32(36), 0x64617461)
  assert.equal(view.getUint16(20, true), 1)
  assert.equal(view.getUint16(22, true), 1)
  assert.equal(view.getUint16(34, true), 16)
  assert.equal(view.getUint32(40, true) + 44, view.byteLength)
  return { rate: view.getUint32(24, true), samples: (view.byteLength - 44) / 2, view }
}

function sampleAt(wav, index) {
  return wav.view.getInt16(44 + index * 2, true)
}

test('demo WAV stems align and the lead matches its known notes', async () => {
  const demo = createDemo()
  const [song, lead] = await Promise.all([readWav(demo.song), readWav(demo.lead)])
  assert.equal(song.rate, lead.rate)
  assert.equal(song.samples, lead.samples)
  assert.equal(song.samples / song.rate, 25)
  assert.ok(demo.notes[0].start > 1)
  assert.ok(demo.notes.at(-1).end < song.samples / song.rate)
  assert.notEqual(sampleAt(song, song.rate / 3), 0)
  assert.equal(sampleAt(lead, lead.rate / 3), 0)

  for (const { start, end, hz } of demo.notes) {
    const stops = []
    for (let index = Math.ceil((start + 0.05) * lead.rate); index < (end - 0.1) * lead.rate; index++) {
      if (sampleAt(lead, index - 1) <= 0 && sampleAt(lead, index) > 0) stops.push(index)
    }
    const measured = lead.rate * (stops.length - 1) / (stops.at(-1) - stops[0])
    assert.ok(Math.abs(measured - hz) < 0.4, `Expected ${hz} Hz, measured ${measured} Hz`)
  }
})
