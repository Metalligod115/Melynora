// Realtime "you hit the note" feedback at the playhead: a burst (ring +
// sparks) when a match begins, and a glow while it is held. This module only
// tracks state and computes what to draw; timeline.js does the canvas work.
// Everything is driven by wall-clock time (performance.now() milliseconds) so
// the animation runs at the same speed whatever the frame rate.

export const HIT_EFFECTS = {
  ringMs: 420,
  ringRadius: [4, 28],
  burstSparks: 10,
  sparkMs: [420, 640],
  sparkSpeed: [90, 210], // px/s
  drag: 4.5, // 1/s: sparks decelerate quickly so they stay near the playhead
  gravity: 240, // px/s²
  flashMs: 220,
  // Pitch tracking can drop a match for a frame or two; a re-match on the same
  // note sooner than this after it ended is the same hit, not a new one.
  rematchGapMs: 120,
  glowAttackMs: 70,
  glowReleaseMs: 150,
  glowFullAfterMs: 1500, // the glow builds up to full strength over a long hold
  pulseMs: 700,
  holdSparkEveryMs: [150, 280],
  holdSparkMs: 380,
  // Song time jumping by more than this between draws is a seek (or a tab
  // that was in the background), not playback.
  maxStepSeconds: 0.5,
};

const lerp = (from, to, amount) => from + (to - from) * amount;
const easeOut = (progress) => 1 - (1 - progress) ** 3;
const SPARK_COLORS = ['#8dffec', '#8dffec', '#8dffec', '#ffffff'];

export function createHitEffects({ random = Math.random, settings = HIT_EFFECTS } = {}) {
  const span = ([low, high]) => lerp(low, high, random());
  let lastNow = null;
  let lastTime = null;
  let holdNote = null; // note being matched right now
  let holdStart = 0;
  let lastEnd = -Infinity; // when the previous match ended, for flicker debouncing
  let lastNote = null;
  let lastHoldStart = 0;
  let glowNote = null; // keeps the glow placed while it fades out
  let glow = 0;
  let nextHoldSpark = 0;
  let reduced = false;
  let bursts = [];
  let sparks = [];

  function reset() {
    lastNow = lastTime = holdNote = lastNote = glowNote = null;
    lastEnd = -Infinity;
    glow = 0;
    bursts = [];
    sparks = [];
  }

  function spark(now, note, life, speed, angle) {
    sparks.push({
      born: now, note, life,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: span([1.2, 2.4]),
      color: SPARK_COLORS[Math.floor(random() * SPARK_COLORS.length)],
    });
  }

  function burst(now, note) {
    bursts.push({ born: now, note });
    const count = settings.burstSparks;
    for (let index = 0; index < count; index++) {
      // Evenly spread with jitter, so a burst never clumps to one side.
      const angle = (index + random() * 0.8) / count * Math.PI * 2;
      spark(now, note, span(settings.sparkMs), span(settings.sparkSpeed), angle);
    }
  }

  function update({ now, time, matched, note, playing, reducedMotion = false }) {
    reduced = reducedMotion;
    const dt = lastNow === null ? 0 : Math.min(100, Math.max(0, now - lastNow));
    if (lastTime !== null && (time < lastTime - 1e-3 || time - lastTime > settings.maxStepSeconds)) reset();
    const advanced = lastTime !== null && time > lastTime;
    lastNow = now;
    lastTime = time;

    const hit = Boolean(playing && matched && note !== null && note !== undefined);
    if (hit && note !== holdNote && (holdNote !== null || advanced)) {
      // A brief dropout on the same note continues the earlier hit (and its
      // glow build-up) instead of firing another burst.
      const flicker = holdNote === null && note === lastNote && now - lastEnd < settings.rematchGapMs;
      if (!flicker && !reduced) burst(now, note);
      holdStart = flicker ? lastHoldStart : now;
      holdNote = glowNote = note;
      nextHoldSpark = now + span(settings.holdSparkEveryMs);
    } else if (!hit && holdNote !== null) {
      lastEnd = now;
      lastNote = holdNote;
      lastHoldStart = holdStart;
      holdNote = null;
    }

    if (holdNote !== null) {
      glow = reduced ? 1 : Math.min(1, glow + dt / settings.glowAttackMs);
      if (!reduced && now >= nextHoldSpark) {
        // An occasional ember drifting up off the contact point while held.
        spark(now, holdNote, settings.holdSparkMs, span([40, 90]), -Math.PI / 2 + span([-1.1, 1.1]));
        nextHoldSpark = now + span(settings.holdSparkEveryMs);
      }
    } else glow = reduced ? 0 : Math.max(0, glow - dt / settings.glowReleaseMs);
    if (reduced) {
      bursts = [];
      sparks = [];
    }
    bursts = bursts.filter((item) => now - item.born < Math.max(settings.ringMs, settings.flashMs));
    sparks = sparks.filter((item) => now - item.born < item.life);
  }

  // What to draw at `now`, in pixels relative to the contact point
  // (playhead x, y of the note); `note` says which row each piece sits on.
  function frame(now) {
    const rings = [];
    let flash = 0;
    for (const { born, note } of bursts) {
      const age = now - born;
      flash = Math.max(flash, 1 - age / settings.flashMs);
      if (age >= settings.ringMs) continue;
      const progress = easeOut(age / settings.ringMs);
      rings.push({
        note,
        radius: lerp(...settings.ringRadius, progress),
        width: lerp(2.6, 0.6, progress),
        alpha: (1 - age / settings.ringMs) ** 1.5,
        core: Math.max(0, 1 - age / 140), // white pop at the very start
      });
    }
    const k = settings.drag;
    const particles = sparks.map(({ born, note, life, vx, vy, size, color }) => {
      // Closed-form motion with linear drag plus gravity, so positions depend
      // only on age and not on how often frames happen to be drawn.
      const t = Math.max(0, now - born) / 1000;
      const travel = (1 - Math.exp(-k * t)) / k;
      const remaining = Math.max(0, 1 - (now - born) / life);
      return { note, dx: vx * travel, dy: vy * travel + 0.5 * settings.gravity * t * t, size: size * (0.5 + remaining / 2), alpha: remaining ** 1.4, color };
    });
    let halo = null;
    if (glow > 0 && glowNote !== null) {
      // Frozen at release, so the fade-out starts from the glow as it was.
      const held = holdNote === null ? lastEnd - lastHoldStart : now - holdStart;
      const strength = reduced ? 0.6 : glow * lerp(0.55, 1, Math.min(1, held / settings.glowFullAfterMs));
      const pulse = reduced ? 0 : Math.sin(held / settings.pulseMs * Math.PI * 2);
      halo = { note: glowNote, intensity: strength * (1 + 0.15 * pulse), radius: 12 + 8 * strength + 1.5 * pulse };
    }
    return { rings, sparks: particles, glow: halo, flash: Math.max(0, flash) };
  }

  return {
    update,
    frame,
    reset,
    get bursts() { return bursts.length; },
    get holding() { return holdNote !== null; },
    // Whether anything is still on screen or fading, i.e. worth another frame.
    get alive() { return bursts.length > 0 || sparks.length > 0 || (glow > 0 && !reduced) || holdNote !== null; },
  };
}
