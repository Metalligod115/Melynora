import { test } from 'node:test';
import { equal, ok } from 'node:assert/strict';
import { followClock } from '../src/transport.js';
import { easeRange } from '../src/timeline.js';

test('playhead advances with frame time between coarse audio clock reports', () => {
  // The audio clock only reports 10.00s at t=1000ms; frames keep arriving at 60Hz.
  let clock = followClock(null, 10, 1000);
  let time = null;
  for (let frame = 1; frame <= 6; frame++) {
    clock = followClock(clock, 10, 1000 + frame * 16.7);
    time = clock.time;
  }
  // Monotonic and close to real elapsed time (about 0.1s), not stuck at 10.00.
  ok(time > 10.05 && time < 10.11, `expected ~10.1, got ${time}`);
});

test('playhead tracks a fresh audio report without a visible jump', () => {
  let clock = followClock(null, 10, 0);
  clock = followClock(clock, 10, 16.7);
  const before = clock.time;
  clock = followClock(clock, 10.0167 + 0.03, 33.4); // audio catches up with a small lag
  ok(Math.abs(clock.time - before) < 0.05, 'small corrections stay under one frame of motion');
});

test('a seek or large gap snaps the playhead to the audio clock', () => {
  let clock = followClock(null, 10, 0);
  clock = followClock(clock, 42, 16.7);
  equal(clock.time, 42);
  // After a seek the caller passes null, so the next frame starts fresh.
  equal(followClock(null, 3, 500).time, 3);
});

test('playback rate scales how fast the playhead advances', () => {
  // At half speed, one second of frame time moves the playhead half a second.
  let clock = followClock(null, 0, 0, 0.5);
  clock = followClock(clock, 0.5, 1000, 0.5);
  ok(Math.abs(clock.time - 0.5) < 1e-9, `expected 0.5, got ${clock.time}`);
});

test('pitch range eases toward a new fit instead of jumping', () => {
  const start = { low: 50, high: 70 };
  const step = easeRange(start, [60, 80], 1 / 60);
  ok(step.low > 50 && step.low < 60, 'moves toward the target');
  ok(step.high > 70 && step.high < 80, 'moves toward the target');
  const settled = easeRange(start, [60, 80], 5);
  ok(Math.abs(settled.low - 60) < 0.01 && Math.abs(settled.high - 80) < 0.01);
  equal(easeRange(undefined, [60, 80], 0).low, 60);
});
