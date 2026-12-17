import assert from 'node:assert/strict';
import test from 'node:test';
import { createDemo } from '../src/demo.js';
import { prepareReference } from '../src/prepare-worker.js';
import { buildReferenceNotes, estimateTuning } from '../src/reference-notes.js';
import { FRAME_SECONDS } from '../src/scoring.js';

const midiHz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const centsBetween = (hz, reference) => 1200 * Math.log2(hz / reference);

// Builds a per-frame Hz track from [frames, midi or null, cents curve] parts.
function track(...parts) {
  const targets = [];
  for (const [frames, midi, cents = () => 0] of parts) {
    for (let index = 0; index < frames; index += 1) {
      targets.push(midi === null ? null : midiHz(midi + cents(index) / 100));
    }
  }
  return targets;
}

test('keeps a note with wide vibrato across a semitone boundary as one note', () => {
  // Sung 20 cents sharp with ±50 cents of vibrato, so frame-by-frame rounding
  // would alternate between A3 and B♭3.
  const vibrato = (index) => 20 + 50 * Math.sin(2 * Math.PI * 5.5 * index * FRAME_SECONDS);
  const { targets, notes } = buildReferenceNotes(track([4, null], [30, 57, vibrato], [4, null]));
  assert.equal(notes.length, 1);
  assert.equal(notes[0].midi, 57);
  assert.deepEqual(targets.slice(4, 34), new Array(30).fill(notes[0].hz));
  assert.deepEqual([...targets.slice(0, 4), ...targets.slice(34)], new Array(8).fill(null));
});

test('separates legato notes and absorbs the slides between them', () => {
  const { notes } = buildReferenceNotes(track(
    [10, 60],
    [1, 61],
    [10, 62],
    // Two frames still moving quickly from 62 toward 65.
    [2, 63, (index) => 120 * index],
    [10, 65],
  ));
  assert.deepEqual(notes.map(({ midi }) => midi), [60, 62, 65]);
});

test('keeps quick runs of short notes', () => {
  const run = [60, 62, 64, 62, 60, 59, 60, 62, 64, 65];
  const { notes } = buildReferenceNotes(track(...run.map((midi) => [3, midi])));
  assert.deepEqual(notes.map(({ midi }) => midi), run);
});

test('corrects a brief octave error inside a held note', () => {
  const { notes, targets } = buildReferenceNotes(track([8, 50], [2, 38], [8, 50]));
  assert.equal(notes.length, 1);
  assert.ok(targets.every((hz) => Math.abs(centsBetween(hz, midiHz(50))) < 1e-6));
});

test('follows a recording tuned away from A440', () => {
  const melody = [57, 59, 60, 62, 64, 62, 60, 59, 57, 55];
  const flat = (index) => -38 + 6 * Math.sin(index);
  const targets = track(...melody.flatMap((midi) => [[8, midi, flat], [2, null]]));
  assert.ok(Math.abs(estimateTuning(targets) * 100 + 38) < 2);

  const reference = buildReferenceNotes(targets);
  assert.deepEqual(reference.notes.map(({ midi }) => midi), melody);
  for (const note of reference.notes) {
    assert.ok(Math.abs(centsBetween(note.hz, midiHz(note.midi)) + 38) < 2, `${note.hz} Hz should sit 38 cents flat`);
  }
});

test('keeps the A440 grid when too few frames agree on a tuning', () => {
  assert.equal(estimateTuning(track([10, 60, () => -30])), 0);
  const scattered = track(...Array.from({ length: 60 }, (_, index) => [1, 60, () => (index * 37) % 100 - 50]));
  assert.equal(estimateTuning(scattered), 0);
});

test('turns the demo lead into its known notes', () => {
  const demo = createDemo();
  const sampleRate = 24000;
  return demo.lead.arrayBuffer().then((buffer) => {
    const view = new DataView(buffer);
    const samples = new Float32Array((buffer.byteLength - 44) / 2);
    for (let index = 0; index < samples.length; index += 1) samples[index] = view.getInt16(44 + 2 * index, true) / 32768;

    const { targets: raw } = prepareReference({ samples, sampleRate, duration: samples.length / sampleRate });
    const { notes, targets, tuningCents } = buildReferenceNotes(raw);
    assert.ok(Math.abs(tuningCents) < 1);
    assert.equal(notes.length, demo.notes.length);
    for (const [index, expected] of demo.notes.entries()) {
      assert.ok(Math.abs(centsBetween(notes[index].hz, expected.hz)) < 1, `note ${index} pitch`);
      assert.ok(Math.abs(notes[index].startFrame * FRAME_SECONDS - expected.start) < 0.1, `note ${index} start`);
      assert.ok(Math.abs(notes[index].endFrame * FRAME_SECONDS - expected.end) < 0.15, `note ${index} end`);
    }
    assert.equal(targets.filter(Boolean).length, notes.reduce((total, note) => total + note.endFrame - note.startFrame, 0));
  });
});
