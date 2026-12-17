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
  return { effects, step, run, seek: (to) => { time = to; }, get now() { return now; } };
}

test('a new hit spawns exactly one burst, and holding it spawns no more', () => {
  const session = player();
  const { effects, step, run } = session;
  run(5);
  equal(effects.bursts, 0);
  step({ matched: true });
  equal(effects.bursts, 1);
  ok(effects.holding);
  run(20, { matched: true }); // ~330ms of holding, still within the burst's life
  equal(effects.bursts, 1);
  const { rings, sparks, glow } = effects.frame(session.now);
  ok(Array.isArray(rings) && Array.isArray(sparks));
  ok(glow);
});

test('a flicker within the debounce gap does not burst again', () => {
  const { effects, step, run } = player();
  step({ matched: true });
  run(40, { matched: true }); // let the first burst expire
  equal(effects.bursts, 0);
  run(3, { matched: false }); // a 50ms dropout
  step({ matched: true });
  equal(effects.bursts, 0);
  ok(effects.holding);
});

test('matching again after a real gap, or on a different note, bursts', () => {
  const { effects, step, run } = player();
  step({ matched: true });
  run(40, { matched: true });
  run(Math.ceil(HIT_EFFECTS.rematchGapMs / FRAME_MS) + 1, { matched: false });
  step({ matched: true });
  equal(effects.bursts, 1);

  run(40, { matched: true });
  run(2, { matched: false }); // a short gap, but the melody moved on
  step({ matched: true, note: 62 });
  equal(effects.bursts, 1);
  run(40, { matched: true, note: 62 });
  step({ matched: true, note: 64 }); // legato into the next note, matched throughout
  equal(effects.bursts, 1);
});

test('bursts expire after their lifetime and the glow fades out', () => {
  const { effects, step, run } = player();
  step({ matched: true });
  run(10, { matched: true });
  ok(effects.alive);
  run(Math.ceil(HIT_EFFECTS.ringMs / FRAME_MS), { matched: false });
  equal(effects.bursts, 0);
  equal(effects.frame(0).rings.length, 0);
  run(Math.ceil(Math.max(...HIT_EFFECTS.sparkMs) / FRAME_MS), { matched: false });
  equal(effects.alive, false);
  deepEqual(effects.frame(0), { rings: [], sparks: [], glow: null, flash: 0 });
});

test('no bursts while paused or when song time does not advance', () => {
  const paused = player();
  paused.run(3, { playing: false });
  paused.run(5, { matched: true, playing: false });
  equal(paused.effects.bursts, 0);
  equal(paused.effects.holding, false);

  const stalled = player();
  stalled.run(3);
  stalled.step({ matched: true, advance: false });
  equal(stalled.effects.bursts, 0);
  stalled.step({ matched: true }); // playback moves again: now it counts
  equal(stalled.effects.bursts, 1);
});

test('seeking resets the effects and does not burst on the seek itself', () => {
  const { effects, step, seek } = player();
  step({ matched: true });
  equal(effects.bursts, 1);
  seek(2); // scrubbed back while still matching
  step({ matched: true });
  equal(effects.bursts, 0);
  equal(effects.alive, false);
  step({ matched: true }); // then playback continues from there
  equal(effects.bursts, 1);

  step({ matched: false });
  seek(30); // a jump forward is a seek too
  step({ matched: true });
  equal(effects.bursts, 0);
});

test('reduced motion shows only a static highlight, with no particles', () => {
  const session = player({ reducedMotion: true });
  const { effects, step, run } = session;
  step({ matched: true });
  equal(effects.bursts, 0);
  const first = effects.frame(session.now);
  deepEqual([first.rings, first.sparks, first.flash], [[], [], 0]);
  ok(first.glow);
  run(30, { matched: true });
  const later = effects.frame(session.now);
  equal(later.sparks.length, 0);
  deepEqual(later.glow, first.glow); // no pulsing or build-up
  step({ matched: false });
  equal(effects.frame(session.now).glow, null);
  equal(effects.alive, false);
});
