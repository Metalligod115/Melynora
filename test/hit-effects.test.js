import { test } from 'node:test';
import { deepEqual, equal, ok } from 'node:assert/strict';
import { createHitEffects, HIT_EFFECTS } from '../src/hit-effects.js';

const FRAME_MS = 1000 / 60;

// Drives the effects like the render loop would: one update per animation
// frame, with song time advancing in step with wall time while playing.
function player({ reducedMotion = false } = {}) {
  const effects = createHitEffects({ random: () => 0.5 });
  let now = 1000;
  let time = 10;
  const step = ({ matched = false, note = 60, playing = true, advance = playing, ms = FRAME_MS } = {}) => {
    now += ms;
    if (advance) time += ms / 1000;
    effects.update({ now, time, matched, note, playing, reducedMotion });
    return effects;
  };
  // A first, idle draw: effects need a previous song time to tell playback
  // from a jump.
  effects.update({ now, time, matched: false, note: null, playing: false, reducedMotion });
  const run = (frames, options) => {
    for (let index = 0; index < frames; index++) step(options);
    return effects;
  };
  const frame = () => effects.frame(now);
  const freshSparks = () => frame().sparks.filter(({ alpha }) => alpha === 1);
  return { effects, step, run, frame, freshSparks, seek: (to) => { time = to; } };
}

test('a hit starts a spray and keeps emitting sparks for the entire hold', () => {
  const { effects, step, run, frame, freshSparks } = player();
  run(5);
  equal(frame().sparks.length, 0);
  step({ matched: true });
  equal(freshSparks().length, HIT_EFFECTS.initialSparks);
  ok(effects.holding);
  equal(frame().glow.note, 60);
  step({ matched: true });
  ok(frame().sparks.some(({ dx, dy, tailX, tailY }) => Math.hypot(dx - tailX, dy - tailY) > 0));
  // Well beyond the first sparks' lifespan, the spray should still be visible
  // on every frame, with fresh sparks still appearing.
  let emitted = 0;
  for (let index = 0; index < 180; index++) {
    step({ matched: true });
    ok(frame().sparks.length > 0);
    if (index >= 120) emitted += freshSparks().length;
  }
  ok(emitted > HIT_EFFECTS.initialSparks);
});

test('a brief dropout resumes the ongoing spray without replaying the initial spray', () => {
  const { effects, step, run, freshSparks } = player();
  step({ matched: true });
  run(3, { matched: false }); // a 50ms dropout
  step({ matched: true });
  equal(freshSparks().length, HIT_EFFECTS.holdSparks);
  ok(effects.holding);
});

test('a match after a real gap or a change of note starts a fresh spray', () => {
  const { step, run, freshSparks } = player();
  step({ matched: true });
  run(Math.ceil(HIT_EFFECTS.rematchGapMs / FRAME_MS) + 1, { matched: false });
  step({ matched: true });
  equal(freshSparks().length, HIT_EFFECTS.initialSparks);
  step({ matched: true, note: 62 });
  equal(freshSparks().length, HIT_EFFECTS.initialSparks);
  ok(freshSparks().every(({ note }) => note === 62));
});

test('releasing the note stops emission and the remaining sparks fade out', () => {
  const { effects, step, run, frame, freshSparks } = player();
  step({ matched: true });
  run(60, { matched: true });
  step({ matched: false });
  equal(freshSparks().length, 0);
  equal(frame().glow, null);
  ok(effects.alive);
  run(Math.ceil(Math.max(...HIT_EFFECTS.sparkMs) / FRAME_MS), { matched: false });
  equal(effects.alive, false);
  deepEqual(frame(), { sparks: [], glow: null });
});

test('no new sparks while paused or when song time does not advance', () => {
  const paused = player();
  paused.step({ matched: true });
  paused.run(5, { matched: true, playing: false });
  equal(paused.freshSparks().length, 0);
  equal(paused.effects.holding, false);

  const stalled = player();
  stalled.step({ matched: true });
  stalled.step({ matched: true, note: 62, advance: false });
  equal(stalled.freshSparks().length, 0);
  stalled.run(40, { matched: true, advance: false });
  equal(stalled.frame().sparks.length, 0);
  stalled.step({ matched: true });
  equal(stalled.freshSparks().length, HIT_EFFECTS.holdSparks);
});

test('seeking clears existing sparks and waits for playback to resume', () => {
  const { effects, step, seek, frame, freshSparks } = player();
  step({ matched: true });
  equal(freshSparks().length, HIT_EFFECTS.initialSparks);
  seek(2); // scrubbed back while still matching
  step({ matched: true });
  equal(effects.alive, false);
  step({ matched: true });
  equal(freshSparks().length, HIT_EFFECTS.initialSparks);

  step({ matched: false });
  seek(30); // a jump forward is a seek too
  step({ matched: true });
  equal(frame().sparks.length, 0);
});

test('reduced motion shows only a static highlight, with no particles', () => {
  const { effects, step, run, frame } = player({ reducedMotion: true });
  step({ matched: true });
  const first = frame();
  deepEqual(first.sparks, []);
  ok(first.glow);
  run(60, { matched: true });
  deepEqual(frame(), first);
  step({ matched: false });
  equal(frame().glow, null);
  equal(effects.alive, false);
});
