import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzePitch } from '../src/pitch.js';
import { prepareReference } from '../src/prepare-worker.js';

const SAMPLE_RATE = 12000;

function makeSignal(duration, sampler, sampleRate = SAMPLE_RATE) {
  return Float32Array.from({ length: Math.round(duration * sampleRate) }, (_, index) => sampler(index / sampleRate));
}

function assertNearPitch(measured, expected, toleranceCents = 10) {
  assert.ok(measured !== null, `Expected a detected pitch near ${expected} Hz`);
  const cents = 1200 * Math.log2(measured / expected);
  assert.ok(Math.abs(cents) <= toleranceCents, `${measured} Hz was ${cents} cents from ${expected} Hz`);
}

test('detects known frequencies at a live microphone window size', () => {
  for (const frequency of [55, 60, 82.41, 146.83, 220, 440, 880, 1100, 1195, 1200]) {
    const signal = makeSignal(0.064, (time) => 0.4 * Math.sin(2 * Math.PI * frequency * time + 0.7));
    const pitch = analyzePitch(signal, SAMPLE_RATE);
    assertNearPitch(pitch.hz, frequency);
    assert.ok(pitch.clarity > 0.95);
    assert.equal(pitch.clipped, false);
  }
});

test('keeps the correct octave at the upper limit for a 44.1 kHz microphone', () => {
  const analysisRate = 44100 / 4;
  for (const phase of [0, 0.3, 1.4, 2.5]) {
    const signal = makeSignal(0.064, (time) => 0.4 * Math.sin(2 * Math.PI * 1200 * time + phase), analysisRate);
    assertNearPitch(analyzePitch(signal, analysisRate).hz, 1200, 2);
  }
});

test('tracks a fundamental with stronger harmonics', () => {
  const frequency = 196;
  const signal = makeSignal(0.064, (time) => {
    const phase = 2 * Math.PI * frequency * time;
    return 0.15 * Math.sin(phase) + 0.3 * Math.sin(2 * phase) + 0.17 * Math.sin(3 * phase);
  });
  assertNearPitch(analyzePitch(signal, SAMPLE_RATE).hz, frequency);
});

test('reports silence, random noise, malformed samples and clipping without a pitch', () => {
  const silent = analyzePitch(makeSignal(0.064, () => 0.04), SAMPLE_RATE);
  assert.equal(silent.hz, null);
  assert.ok(silent.rms < 0.00001);

  let seed = 0x12345678;
  const noise = makeSignal(0.064, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 2 ** 32 - 0.5) * 0.5;
  });
  assert.equal(analyzePitch(noise, SAMPLE_RATE).hz, null);
  assert.equal(analyzePitch(Float32Array.of(0, NaN, 0), SAMPLE_RATE).hz, null);

  const peakSignal = makeSignal(0.064, (time) => Math.sign(Math.sin(2 * Math.PI * 220 * time)));
  const clipped = analyzePitch(peakSignal, SAMPLE_RATE);
  assert.equal(clipped.hz, null);
  assert.equal(clipped.clipped, true);
});

test('prepares voiced targets on the song clock and leaves a gap unscored', () => {
  const sampleRate = 44100;
  const samples = makeSignal(1.5, (time) => {
    if (time < 0.45) return 0.3 * Math.sin(2 * Math.PI * 196 * time);
    if (time >= 0.9 && time < 1.35) return 0.3 * Math.sin(2 * Math.PI * 293.66 * time);
    return 0;
  }, sampleRate);

  const { targets, metrics } = prepareReference({ samples, sampleRate, duration: 1.5 });
  assert.equal(targets.length, 30);
  assertNearPitch(targets[4], 196);
  assert.equal(targets[12], null);
  assertNearPitch(targets[21], 293.66);
  assert.equal(targets[28], null);
  assert.equal(metrics.targetFrames, targets.filter((pitch) => pitch !== null).length);
  assert.equal(metrics.totalFrames, 30);
  assert.equal(metrics.analysisSampleRate, SAMPLE_RATE);
  assert.ok(metrics.processingMs >= 0);
});

test('rejects an isolated periodic reference frame and fails empty input clearly', () => {
  const samples = makeSignal(0.5, (time) => {
    return time >= 0.19 && time < 0.26 ? 0.3 * Math.sin(2 * Math.PI * 220 * time) : 0;
  });
  const { targets } = prepareReference({ samples, sampleRate: SAMPLE_RATE, duration: 0.5 });
  assert.ok(targets.every((pitch) => pitch === null));
  assert.throws(() => prepareReference({ samples: new Float32Array(), sampleRate: SAMPLE_RATE, duration: 0 }), /no usable audio/);
});
