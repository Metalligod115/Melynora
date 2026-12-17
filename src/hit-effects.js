// Emit sparks at the playhead while a note matches. This module tracks the
// particles; timeline.js draws them.
// Everything is driven by wall-clock time (performance.now() milliseconds) so
// the animation runs at the same speed whatever the frame rate.

export const HIT_EFFECTS = {
  initialSparks: 14,
  holdSparks: 4,
  holdSparkEveryMs: [35, 55],
  sparkMs: [370, 580],
  sparkSpeed: [130, 290], // px/s
  trailMs: 55,
  drag: 3.5, // 1/s
  gravity: 240, // px/s²
  // A brief pitch-tracking dropout shouldn't replay the initial spray.
  rematchGapMs: 120,
  // Song time jumping by more than this between draws is a seek (or a tab
  // that was in the background), not playback.
  maxStepSeconds: 0.5,
};

const lerp = (from, to, amount) => from + (to - from) * amount;
const STATIC_HIGHLIGHT = { intensity: 0.6, radius: 17 };
const HIT_HIGHLIGHT = { intensity: 1, radius: 28 };
const SPARK_COLORS = ['#8dffec', '#8dffec', '#83c8ff', '#ffffff'];

export function createHitEffects({ random = Math.random, settings = HIT_EFFECTS } = {}) {
  const span = ([low, high]) => lerp(low, high, random());
  let lastTime = null;
  let holdNote = null;
  let lastEnd = -Infinity;
  let lastNote = null;
  let nextHoldSpark = 0;
  let reduced = false;
  let sparks = [];

  function reset() {
    lastTime = holdNote = lastNote = null;
    lastEnd = -Infinity;
    nextHoldSpark = 0;
    sparks = [];
  }

  function emit(now, note, count) {
    for (let index = 0; index < count; index++) {
      // Spread sparks to both sides of the playhead, with an upward bias.
      const angle = -Math.PI / 2 + ((index + random()) / count - 0.5) * Math.PI * 1.5;
      const speed = span(settings.sparkSpeed);
      sparks.push({
        born: now,
        note,
        life: span(settings.sparkMs),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: span([1.6, 3]),
        color: SPARK_COLORS[Math.floor(random() * SPARK_COLORS.length)],
      });
    }
  }

  function update({ now, time, matched, note, playing, reducedMotion = false }) {
    reduced = reducedMotion;
    if (lastTime !== null && (time < lastTime - 1e-3 || time - lastTime > settings.maxStepSeconds)) reset();
    const advanced = lastTime !== null && time > lastTime;
    lastTime = time;

    const hit = Boolean(playing && matched && note !== null && note !== undefined);
    if (hit && note !== holdNote && advanced) {
      const flicker = holdNote === null && note === lastNote && now - lastEnd < settings.rematchGapMs;
      holdNote = note;
      if (!flicker) {
        if (!reduced) emit(now, note, settings.initialSparks);
        nextHoldSpark = now + span(settings.holdSparkEveryMs);
      }
    } else if (!hit && holdNote !== null) {
      lastEnd = now;
      lastNote = holdNote;
      holdNote = null;
    }

    if (!reduced && advanced && holdNote !== null && now >= nextHoldSpark) {
      emit(now, holdNote, settings.holdSparks);
      nextHoldSpark = now + span(settings.holdSparkEveryMs);
    }
    sparks = reduced ? [] : sparks.filter((item) => now - item.born < item.life);
  }

  // What to draw at `now`, in pixels relative to the contact point
  // (playhead x, y of the note); `note` says which row each piece sits on.
  function frame(now) {
    const k = settings.drag;
    const distance = (seconds) => (1 - Math.exp(-k * seconds)) / k;
    const particles = sparks.map(({ born, note, life, vx, vy, size, color }) => {
      // Closed-form motion with linear drag plus gravity, so positions depend
      // only on age and not on how often frames happen to be drawn.
      const age = Math.max(0, now - born);
      const t = age / 1000;
      const trailTime = Math.max(0, age - settings.trailMs) / 1000;
      const travel = distance(t);
      const trailTravel = distance(trailTime);
      const remaining = Math.max(0, 1 - age / life);
      return {
        note,
        dx: vx * travel,
        dy: vy * travel + 0.5 * settings.gravity * t ** 2,
        tailX: vx * trailTravel,
        tailY: vy * trailTravel + 0.5 * settings.gravity * trailTime ** 2,
        size: size * (0.5 + remaining / 2),
        alpha: remaining ** 1.2,
        color,
      };
    });
    const highlight = reduced ? STATIC_HIGHLIGHT : HIT_HIGHLIGHT;
    const glow = holdNote === null ? null : { note: holdNote, ...highlight };
    return { sparks: particles, glow };
  }

  return {
    update,
    frame,
    reset,
    get holding() { return holdNote !== null; },
    get alive() { return sparks.length > 0; },
  };
}
