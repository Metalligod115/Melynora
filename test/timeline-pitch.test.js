import test from 'node:test';
import assert from 'node:assert/strict';
import { quantizePitch, comparePitch } from '../src/scoring.js';

test('reference pitches snap to the nearest semitone for feedback', () => {
  assert.ok(Math.abs(quantizePitch(445) - 440) < 1e-9);
  const next = 440 * 2 ** (1 / 12);
  assert.ok(Math.abs(quantizePitch(455) - next) < 1e-9);
  assert.equal(quantizePitch(null), null);
  assert.equal(comparePitch(440, quantizePitch(445)), 0);
});
