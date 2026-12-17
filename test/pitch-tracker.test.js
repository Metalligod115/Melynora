import assert from 'node:assert/strict';
import test from 'node:test';
import { trackPitch } from '../src/pitch-tracker.js';

// A candidate as the detector reports it: cost is sqrt(1 - clarity) plus the
// longer-period penalty, which grows by 0.11 per octave.
function candidate(hz, clarity, octavesBelowShortest = 0) {
  return { hz, clarity, cost: Math.sqrt(1 - clarity) + 0.11 * octavesBelowShortest };
}

test('follows the line through a frame where accompaniment is slightly clearer', () => {
  const frames = [
    [candidate(220, 0.95)],
    [candidate(220, 0.93)],
    [candidate(330, 0.9), candidate(221, 0.86, 0.58)],
    [candidate(222, 0.94)],
    [candidate(220, 0.95)],
  ];
  assert.deepEqual(trackPitch(frames), [220, 220, 221, 222, 220]);
});

test('keeps a weak frame inside a phrase but not a lone weak frame in a rest', () => {
  const phrase = trackPitch([
    [candidate(196, 0.95)],
    [candidate(196, 0.95)],
    [candidate(197, 0.55)],
    [candidate(196, 0.95)],
    [candidate(196, 0.95)],
  ]);
  assert.equal(phrase[2], 197);

  const rest = trackPitch([[], [], [candidate(197, 0.55)], [], []]);
  assert.deepEqual(rest, [null, null, null, null, null]);
});

test('still makes real leaps between notes', () => {
  const path = trackPitch([
    [candidate(220, 0.95), candidate(110, 0.9, 1)],
    [candidate(220, 0.95), candidate(110, 0.9, 1)],
    [candidate(440, 0.95), candidate(220, 0.9, 1)],
    [candidate(440, 0.95), candidate(220, 0.9, 1)],
  ]);
  assert.deepEqual(path, [220, 220, 440, 440]);
});

test('returns silence for frames without candidates', () => {
  assert.deepEqual(trackPitch([null, [], null]), [null, null, null]);
  assert.deepEqual(trackPitch([]), []);
});
