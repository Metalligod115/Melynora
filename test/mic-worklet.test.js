import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { analyzePitch } from '../src/pitch.js';

const workletSource = readFileSync(fileURLToPath(new URL('../src/mic-worklet.js', import.meta.url)), 'utf8');

// Runs the real worklet source against stubbed AudioWorklet globals and returns
// the frames it posts to its port.
function runWorklet(input, rate) {
  const posted = [];
  let Processor;
  const AudioWorkletProcessor = class {
    constructor() {
      this.port = { postMessage: (message) => posted.push(message) };
    }
  };
  const registerProcessor = (name, cls) => { Processor = cls; };
  const node = new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'currentFrame', workletSource);
  node(AudioWorkletProcessor, registerProcessor, rate, 0);
  const processor = new Processor();
  for (let offset = 0; offset < input.length; offset += 128) {
    processor.process([[input.subarray(offset, offset + 128)]]);
  }
  return posted;
}

function voice(frequency, rate, seconds, hum = 0) {
  return Float32Array.from({ length: Math.round(rate * seconds) }, (_, index) => {
    const time = index / rate;
    let sample = 0;
    for (let harmonic = 1; harmonic <= 6; harmonic += 1) {
      sample += Math.sin(2 * Math.PI * frequency * harmonic * time) / harmonic;
    }
    return 0.2 * sample + hum * (Math.sin(2 * Math.PI * 60 * time) + 0.5 * Math.sin(2 * Math.PI * 120 * time));
  });
}

function detectedPitches(frames) {
  return frames.map(({ samples, sampleRate }) => analyzePitch(samples, sampleRate).hz);
}

test('analyzes at about 24 kHz for both 48 kHz and 44.1 kHz inputs', () => {
  const at48 = runWorklet(voice(220, 48000, 0.2), 48000);
  const at44 = runWorklet(voice(220, 44100, 0.2), 44100);
  assert.ok(at48.length > 0 && at44.length > 0);
  assert.equal(at48[0].sampleRate, 24000);
  assert.ok(Math.abs(at44[0].sampleRate - 22050) < 1);
});

test('mains hum does not pull low voices into the wrong octave', () => {
  const rate = 48000;
  for (const frequency of [82.41, 110, 146.83, 220]) {
    const frames = runWorklet(voice(frequency, rate, 0.6, 0.05), rate);
    const pitches = detectedPitches(frames).slice(2);
    assert.ok(pitches.length > 10);
    for (const hz of pitches) {
      assert.ok(hz !== null, `${frequency} Hz voice was missed`);
      const cents = 1200 * Math.log2(hz / frequency);
      assert.ok(Math.abs(cents) < 15, `${frequency} Hz voice read as ${hz} Hz (${cents.toFixed(1)} cents)`);
    }
  }
});

test('reports high notes within a few cents', () => {
  const rate = 48000;
  const frames = runWorklet(voice(1046.5, rate, 0.6), rate);
  const pitches = detectedPitches(frames).slice(2);
  assert.ok(pitches.length > 10);
  for (const hz of pitches) {
    assert.ok(hz !== null);
    assert.ok(Math.abs(1200 * Math.log2(hz / 1046.5)) < 3);
  }
});
