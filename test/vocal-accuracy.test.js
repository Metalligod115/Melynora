import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareReference } from '../src/prepare-worker.js';
import { FRAME_SECONDS } from '../src/scoring.js';

const MAX_PITCH_ERROR_CENTS = 35;
const MIN_ACCURACY = 0.95;
const WINDOW_MARGIN_SECONDS = 0.033;

function constantPitch(hz) {
  return () => hz;
}

function vibrato(hz, extentCents, rate) {
  return (time) => hz * 2 ** (extentCents * Math.sin(2 * Math.PI * rate * time) / 1200);
}

function makeVocal(segments, sampleRate) {
  const duration = segments.reduce((total, segment) => total + segment.duration, 0);
  const samples = new Float32Array(Math.round(duration * sampleRate));
  let start = 0;
  let randomState = 0x7b964afd;
  const timeline = segments.map(({ duration: length, pitch, harmonics = [0.16, 0.11, 0.06], noise = 0 }) => {
    const end = start + length;
    let phase = 0;
    for (let index = Math.round(start * sampleRate); index < Math.round(end * sampleRate); index += 1) {
      const time = index / sampleRate - start;
      const envelope = Math.max(0, Math.min(1, time / 0.012, (length - time) / 0.018));
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      let sample = (randomState / 2 ** 31 - 1) * noise;
      if (pitch) {
        for (const [harmonic, level] of harmonics.entries()) {
          sample += level * Math.sin((harmonic + 1) * phase + harmonic * 0.7);
        }
        phase += 2 * Math.PI * pitch(time + 0.5 / sampleRate) / sampleRate;
      }
      samples[index] = envelope * sample;
    }
    const segment = { start, end, pitch };
    start = end;
    return segment;
  });
  return { audio: { samples, sampleRate, duration: samples.length / sampleRate }, timeline };
}

function verifyAccuracy(t, segments, sampleRate = 12000) {
  const { audio, timeline } = makeVocal(segments, sampleRate);
  const { targets } = prepareReference(audio);
  assert.equal(targets.length, Math.ceil(audio.duration / FRAME_SECONDS));
  let voiced = 0;
  let correct = 0;
  let missing = 0;
  let grossErrors = 0;
  let unvoiced = 0;
  let falseVoiced = 0;
  let absoluteErrorSum = 0;

  for (const [index, target] of targets.entries()) {
    const time = (index + 0.5) * FRAME_SECONDS;
    const segment = timeline.find(({ start, end }) =>
      time >= start + WINDOW_MARGIN_SECONDS && time < end - WINDOW_MARGIN_SECONDS);
    if (!segment) continue;
    if (!segment.pitch) {
      unvoiced += 1;
      if (target !== null) falseVoiced += 1;
      continue;
    }
    voiced += 1;
    if (target === null) {
      missing += 1;
      continue;
    }
    const expected = segment.pitch(time - segment.start);
    const cents = Math.abs(1200 * Math.log2(target / expected));
    absoluteErrorSum += cents;
    if (cents <= MAX_PITCH_ERROR_CENTS) correct += 1;
    if (cents >= 600) grossErrors += 1;
  }

  const meanError = missing === voiced ? null : absoluteErrorSum / (voiced - missing);
  const errorSummary = meanError === null ? 'no pitch estimates' : `mean absolute error ${meanError.toFixed(2)} cents`;
  const report = `${correct}/${voiced} within ${MAX_PITCH_ERROR_CENTS} cents, ${missing} missing, ` +
    `${grossErrors} gross errors, ${errorSummary}, ` +
    `${falseVoiced}/${unvoiced} false voiced`;
  t.diagnostic(report);
  assert.ok(voiced >= 10, 'The fixture must measure at least ten voiced frames');
  assert.ok(correct / voiced >= MIN_ACCURACY, report);
  assert.ok(meanError !== null && meanError <= 15, report);
  assert.equal(grossErrors, 0, report);
  assert.equal(falseVoiced, 0, report);
}

test('uploaded lead keeps the fundamental when upper harmonics dominate', (t) => {
  verifyAccuracy(t, [
    { duration: 0.7, pitch: constantPitch(82.41), harmonics: [0.02, 0.35, 0.08, 0.12] },
    { duration: 0.7, pitch: constantPitch(196), harmonics: [0.015, 0.40, 0.04, 0.12] },
    { duration: 0.7, pitch: constantPitch(329.63), harmonics: [0.025, 0.04, 0.32, 0.05, 0.03] },
    { duration: 0.7, pitch: constantPitch(698.46), harmonics: [0.025, 0.24, 0.06, 0.06] },
  ]);
});

test('uploaded lead keeps high notes when overtones approach the sampling limit', (t) => {
  verifyAccuracy(t, [
    { duration: 1.2, pitch: vibrato(962, 34, 6.15), harmonics: [0.12, 0.11, 0.05, 0.02, 0.025, 0.07] },
    { duration: 1.2, pitch: vibrato(1050, 34, 6.15), harmonics: [0.045, 0.10, 0.05, 0.05, 0.21] },
    { duration: 1.2, pitch: constantPitch(1125), harmonics: [0.14, 0.1, 0.15, 0.01, 0.13] },
  ]);
});

test('uploaded lead tracks vibrato at the center of each scoring frame', (t) => {
  verifyAccuracy(t, [
    { duration: 1.1, pitch: vibrato(110, 85, 6), harmonics: [0.11, 0.17, 0.12, 0.08, 0.05] },
    { duration: 1.1, pitch: vibrato(293.66, 65, 6.5), harmonics: [0.06, 0.21, 0.16, 0.14, 0.1] },
    { duration: 1.1, pitch: vibrato(587.33, 80, 5.3), harmonics: [0.12, 0.21, 0.12, 0.07] },
  ], 44100);
});

test('uploaded lead follows an octave slide and leaves breaths and rests unscored', (t) => {
  verifyAccuracy(t, [
    { duration: 0.35 },
    { duration: 0.55, pitch: constantPitch(164.81), noise: 0.025 },
    { duration: 0.30, pitch: (time) => 164.81 * 2 ** (time / 0.30), noise: 0.025 },
    { duration: 0.55, pitch: constantPitch(329.62), noise: 0.025 },
    { duration: 0.35, noise: 0.14 },
    { duration: 0.55, pitch: constantPitch(130.81), noise: 0.04 },
    { duration: 0.35 },
  ], 48000);
});

test('uploaded lead keeps quiet sung notes above a quieter noise floor', (t) => {
  verifyAccuracy(t, [
    { duration: 0.35, noise: 0.0004 },
    { duration: 0.65, pitch: constantPitch(146.83), harmonics: [0.0011, 0.001, 0.0005], noise: 0.0004 },
    { duration: 0.65, pitch: constantPitch(220), harmonics: [0.001, 0.0011, 0.00055], noise: 0.0004 },
    { duration: 0.35, noise: 0.0004 },
  ]);
});
