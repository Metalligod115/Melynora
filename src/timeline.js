import { createHitEffects } from './hit-effects.js';
import { comparePitch, FRAME_SECONDS, pitchName } from './scoring.js';

const toNote = (hz) => 69 + 12 * Math.log2(hz / 440);

export const TIMELINE_PLOT_LEFT = 52;
export const TIMELINE_PLOT_RIGHT_INSET = 18;

const SCALE_LABEL_GAP = 13;
// Natural notes in labeling order: when rows are tight, the anchors of each
// octave (C, then G, E, A) keep their labels before the in-between notes.
const SCALE_PRIORITY = [0, 7, 4, 9, 2, 5, 11];
const pitchClass = (note) => ((note % 12) + 12) % 12;
const noteLetter = (note) => pitchName(440 * 2 ** ((note - 69) / 12)).replace(/-?\d+$/, '');
const octaveOf = (note) => Math.floor(note / 12) - 1;

// Lays out the note scale left of the plot, grouped by octave: one band per
// octave carrying a single octave number, with natural-note letters inside it.
// Label placement depends only on the visible range, so it stays put while
// notes light up; lit notes always get a label, and only the neighbors that
// would collide with a lit label are hidden.
export function noteScaleLayout({ low, high, top, bottom, lit = [] }) {
  const y = (note) => bottom - (note - low) / (high - low) * (bottom - top);
  const clamp = (row) => Math.max(top, Math.min(bottom, row));
  const bands = [];
  for (let start = Math.floor(low / 12) * 12; start <= high; start += 12) {
    const first = Math.max(low, start);
    const last = Math.min(high, start + 11);
    const bandTop = clamp(y(last + 0.5));
    const bandBottom = clamp(y(first - 0.5));
    bands.push({ octave: octaveOf(first), top: bandTop, bottom: bandBottom, numbered: bandBottom - bandTop >= 16 });
  }
  const numbered = (note) => bands.find((band) => band.octave === octaveOf(note))?.numbered;
  const name = (note) => numbered(note) ? noteLetter(note) : noteLetter(note) + octaveOf(note);

  const rows = [];
  for (const pc of SCALE_PRIORITY) {
    for (let note = Math.ceil(low); note <= high; note++) {
      if (pitchClass(note) !== pc) continue;
      const row = y(note);
      if (rows.some((other) => Math.abs(other.row - row) < SCALE_LABEL_GAP)) continue;
      rows.push({ note, row });
    }
  }
  rows.sort((a, b) => b.note - a.note);
  const litNotes = [...new Set(lit)].filter((note) => note >= low && note <= high);
  const labels = rows
    .filter(({ note, row }) => !litNotes.some((other) => other !== note && Math.abs(y(other) - row) < SCALE_LABEL_GAP))
    .map(({ note, row }) => ({ note, row, text: name(note), lit: litNotes.includes(note) }));
  for (const note of litNotes) {
    if (!labels.some((label) => label.note === note)) labels.push({ note, row: y(note), text: name(note), lit: true });
  }
  return { bands, gridRows: rows.map(({ row }) => row), labels };
}

// Notes currently under the playhead: the reference melody's note and the
// singer's (allowing a few frames of lag, since the mic trails playback).
export function notesAtPlayhead(time, targets, voiceNote) {
  const frame = Math.floor(time / FRAME_SECONDS);
  const reference = targets[frame] ? Math.round(toNote(targets[frame])) : null;
  let voice = null;
  for (let index = frame; index >= Math.max(0, frame - 3); index--) {
    voice = voiceNote(index);
    if (voice !== null) break;
  }
  return { reference, voice };
}

// The slice of the song currently drawn: snippetLength seconds (or the whole
// song when shorter), centered on the playhead and clamped to the ends.
export function visibleWindow(duration, time, snippetLength = 5) {
  const length = Math.min(snippetLength, duration || snippetLength);
  const start = Math.max(0, Math.min(time - length / 2, Math.max(0, duration - length)));
  return { start, end: start + length, length };
}

// Inverse of the x mapping in drawTimeline: pixel offset within the canvas
// (from its left edge) to a song time, clamped to the visible window.
export function timeAtX(x, width, window) {
  const left = TIMELINE_PLOT_LEFT;
  const right = width - TIMELINE_PLOT_RIGHT_INSET;
  if (!(right > left) || !window?.length) return window?.start ?? 0;
  const ratio = Math.min(1, Math.max(0, (x - left) / (right - left)));
  return window.start + ratio * window.length;
}

// Scrubbing the timeline back discards recorded voice samples at/after the
// new position, so the pitchline from a previous pass disappears (at 0:00,
// entirely) instead of lingering over the part about to be replayed.
export function truncateSamples(samples, seconds) {
  const keep = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds / FRAME_SECONDS) : 0;
  if (samples.length > keep) samples.length = keep;
  return samples;
}

// The position slider stays usable after a song finishes (so it can be
// scrubbed back for review) but is locked while a scored run is in progress,
// which must play through uninterrupted from 0.
export function canScrubTimeline({ ready, scoredRun }) {
  return Boolean(ready) && !scoredRun;
}

// The run of frames around the playhead that hold the same reference note.
export function activeNoteSpan(targets, time) {
  const frame = Math.floor(time / FRAME_SECONDS);
  if (!targets[frame]) return null;
  const note = Math.round(toNote(targets[frame]));
  const same = (index) => targets[index] && Math.round(toNote(targets[index])) === note;
  let first = frame;
  let last = frame;
  while (first > 0 && same(first - 1)) first -= 1;
  while (last < targets.length - 1 && same(last + 1)) last += 1;
  return { note, first, last };
}

export function pitchRange(targets) {
  let low = Infinity;
  let high = -Infinity;
  for (const hz of targets) {
    if (!hz) continue;
    low = Math.min(low, toNote(hz));
    high = Math.max(high, toNote(hz));
  }
  if (!Number.isFinite(low)) return [53, 69];
  const center = (low + high) / 2;
  return [Math.floor(Math.min(low - 2, center - 5)), Math.ceil(Math.max(high + 2, center + 5))];
}

// The pitch range is refit to the notes in each window, so it shifts as notes
// enter and leave. Easing toward the fit keeps the whole scale from jumping.
const RANGE_EASE_SECONDS = 0.25;
export function easeRange(previous, [low, high], elapsedSeconds) {
  if (!previous) return { low, high };
  const amount = 1 - Math.exp(-Math.max(0, elapsedSeconds) / RANGE_EASE_SECONDS);
  return {
    low: previous.low + (low - previous.low) * amount,
    high: previous.high + (high - previous.high) * amount,
  };
}
const rangeEases = new WeakMap();

// Each canvas tracks its own sparks between frames.
const hitEffects = new WeakMap();
const hitEffectsFor = (canvas) => {
  if (!hitEffects.has(canvas)) hitEffects.set(canvas, createHitEffects());
  return hitEffects.get(canvas);
};

function drawHitEffects(context, effects, now, { head, y, left, top, right, bottom, trailWidth }) {
  const { sparks, glow } = effects.frame(now);
  if (!sparks.length && !glow) return;
  context.save();
  context.beginPath();
  context.rect(left, top, right - left, bottom - top);
  context.clip();
  // Grow the burst more gently than the stroke to keep nearby notes visible.
  const effectScale = Math.sqrt(trailWidth / 5);
  // Additive blending reads as light: it brightens the lines underneath
  // instead of painting over them.
  context.globalCompositeOperation = 'lighter';
  if (glow) {
    const row = y(glow.note);
    const radius = glow.radius * effectScale;
    const halo = context.createRadialGradient(head, row, 0, head, row, radius);
    halo.addColorStop(0, `rgba(141, 255, 236, ${0.55 * glow.intensity})`);
    halo.addColorStop(0.45, `rgba(141, 255, 236, ${0.2 * glow.intensity})`);
    halo.addColorStop(1, 'rgba(141, 255, 236, 0)');
    context.globalAlpha = 1;
    context.fillStyle = halo;
    context.fillRect(head - radius, row - radius, radius * 2, radius * 2);
  }
  context.lineCap = 'round';
  for (const { note, dx, dy, tailX, tailY, size, alpha, color } of sparks) {
    const row = y(note);
    const sparkX = head + dx * effectScale;
    const sparkY = row + dy * effectScale;
    context.globalAlpha = alpha * 0.65;
    context.strokeStyle = color;
    context.lineWidth = size * effectScale;
    context.beginPath();
    context.moveTo(head + tailX * effectScale, row + tailY * effectScale);
    context.lineTo(sparkX, sparkY);
    context.stroke();
    context.globalAlpha = alpha;
    context.fillStyle = '#f4ffff';
    context.beginPath();
    context.arc(sparkX, sparkY, size * effectScale, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

// Returns whether hit effects are still animating, so a caller that only
// repaints on changes knows to keep drawing until they have played out.
export function drawTimeline(canvas, { duration, time, targets, samples, range, loop, snippetLength = 5, showNoteLabels = true, isPlaying = false, reducedMotion = false, now = performance.now() }) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return false;
  const scale = window.devicePixelRatio || 1;
  const pixelWidth = Math.round(width * scale);
  const pixelHeight = Math.round(height * scale);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  const context = canvas.getContext('2d');
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, width, height);
  const { start: windowStart, end: windowEnd, length: windowLength } = visibleWindow(duration, time, snippetLength);
  const firstFrame = Math.max(0, Math.floor(windowStart / FRAME_SECONDS));
  const lastFrame = Math.min(targets.length, Math.ceil(windowEnd / FRAME_SECONDS));
  const visibleTargets = targets.slice(firstFrame, lastFrame);
  const fit = visibleTargets.some(Boolean) ? pitchRange(visibleTargets) : range;
  // No song (or a new one loading): start the range over instead of easing from the last.
  if (!duration) rangeEases.delete(canvas);
  const previousRange = rangeEases.get(canvas);
  const eased = easeRange(previousRange, fit, previousRange ? (now - previousRange.now) / 1000 : 0);
  const { low, high } = eased;
  rangeEases.set(canvas, { ...eased, now });
  const left = TIMELINE_PLOT_LEFT;
  const right = width - TIMELINE_PLOT_RIGHT_INSET;
  const compact = width < 460;
  const top = 20;
  const bottom = height - 31;
  const x = (seconds) => left + Math.min(1, Math.max(0, (seconds - windowStart) / windowLength)) * (right - left);
  const y = (note) => bottom - (note - low) / (high - low) * (bottom - top);
  context.font = '500 12px "DM Sans Variable", system-ui';
  context.textAlign = 'right';
  context.textBaseline = 'middle';

  if (loop) {
    context.fillStyle = '#28223a';
    context.fillRect(x(loop.start), top, x(loop.end) - x(loop.start), bottom - top);
  }
  const voiceNote = (index) => {
    const target = targets[index];
    const cents = comparePitch(samples[index]?.hz, target);
    return cents === null ? null : Math.round(toNote(target) + cents / 100);
  };
  const playing = duration ? notesAtPlayhead(time, targets, voiceNote) : { reference: null, voice: null };
  const matched = playing.reference !== null && playing.reference === playing.voice;
  const effects = hitEffectsFor(canvas);
  // No song (or a new one loading): drop anything left over from the last.
  if (!duration) effects.reset();
  else effects.update({ now, time, matched, note: playing.reference, playing: isPlaying, reducedMotion });
  const litColor = (note) => matched && note === playing.reference ? '#8dffec'
    : note === playing.voice ? '#64dfc1' : '#beb0ff';
  const noteScale = noteScaleLayout({ low, high, top, bottom, lit: [playing.reference, playing.voice].filter((note) => note !== null) });
  const semitone = (bottom - top) / (high - low);
  const trailWidth = Math.max(6, Math.min(8, semitone * 0.65));
  for (const { note, lit } of noteScale.labels) {
    if (!lit) continue;
    context.globalAlpha = 0.09;
    context.fillStyle = litColor(note);
    context.fillRect(left, y(note) - semitone / 2, right - left, semitone);
    context.globalAlpha = 1;
  }
  context.fillStyle = '#292935';
  for (const row of noteScale.gridRows) context.fillRect(left, Math.round(row), right - left, 1);
  const bandLeft = 4;
  const bandRight = left - 6;
  noteScale.bands.forEach((band, index) => {
    context.fillStyle = index % 2 ? '#1d1c29' : '#181822';
    context.beginPath();
    context.roundRect(bandLeft, band.top + 1, bandRight - bandLeft, Math.max(0, band.bottom - band.top - 2), 6);
    context.fill();
    if (!band.numbered) return;
    context.textAlign = 'center';
    context.font = '650 10px "DM Sans Variable", system-ui';
    context.fillStyle = '#7b7a92';
    context.fillText(String(band.octave), bandLeft + 9, (band.top + band.bottom) / 2);
  });
  const letterRight = bandRight - 6;
  context.textAlign = 'right';
  for (const { note, row, text, lit } of noteScale.labels) {
    context.font = `${lit ? 720 : 520} 12px "DM Sans Variable", system-ui`;
    if (lit) {
      const color = litColor(note);
      const pillWidth = Math.max(24, context.measureText(text).width + 12);
      context.globalAlpha = 0.22;
      context.fillStyle = color;
      context.beginPath();
      context.roundRect(bandRight - pillWidth - 1, row - 9, pillWidth, 18, 9);
      context.fill();
      context.globalAlpha = 1;
      context.fillStyle = color;
    } else context.fillStyle = pitchClass(note) === 0 ? '#d3d2e2' : '#a3a2b7';
    context.fillText(text, letterRight, row);
  }
  context.font = '500 12px "DM Sans Variable", system-ui';
  const divisions = windowLength === 5 ? 5 : compact ? 4 : 6;
  context.textAlign = 'center';
  for (let index = 0; index <= divisions; index++) {
    const column = Math.round(left + (right - left) * index / divisions);
    context.fillStyle = '#24242f';
    context.fillRect(column, top, 1, bottom - top);
    if (duration) {
      context.fillStyle = '#a3a2b7';
      const seconds = windowStart + windowLength * index / divisions;
      const label = `${Number(seconds.toFixed(1))}s`;
      context.fillText(label, Math.min(column, width - 6 - context.measureText(label).width / 2), bottom + 16);
    }
  }

  const step = Math.max(1, Math.floor((lastFrame - firstFrame) / width));
  context.save();
  context.beginPath();
  context.rect(left, top, right - left, bottom - top);
  context.clip();
  function drawWave(color, noteAt) {
    context.strokeStyle = color;
    context.lineWidth = trailWidth;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    let previous = null;
    const segments = [];
    let segment = null;
    for (let index = firstFrame; index < lastFrame; index += step) {
      const note = noteAt(index);
      if (note === null) {
        if (previous) context.lineTo(previous.x, previous.y);
        previous = null;
        segment = null;
        continue;
      }
      // Ease single-frame jumps without shifting endpoints or bridging silence.
      const next = index + step < lastFrame ? noteAt(index + step) : null;
      const smoothNote = previous && next !== null ? (previous.note + 2 * note + next) / 4 : note;
      const point = { x: x((index + step / 2) * FRAME_SECONDS), y: y(smoothNote), note };
      const startX = x(index * FRAME_SECONDS);
      if (!previous) context.moveTo(startX, point.y);
      else context.quadraticCurveTo(previous.x, previous.y, (previous.x + point.x) / 2, (previous.y + point.y) / 2);
      previous = point;
      if (!segment) {
        // The stroke begins at the frame's leading edge, not the sample midpoint,
        // so the start label is anchored there to line up with the trail.
        segment = { start: { ...point, x: startX }, end: point };
        segments.push(segment);
      } else segment.end = point;
    }
    if (previous) context.lineTo(previous.x, previous.y);
    context.stroke();
    return segments;
  }
  const referenceNote = (index) => targets[index] ? toNote(targets[index]) : null;
  const referenceTrails = drawWave('#beb0ff', referenceNote);
  // The note under the playhead glows, so the eye finds what to sing now.
  const active = activeNoteSpan(targets, time);
  if (duration && active) {
    context.save();
    context.beginPath();
    const glowStart = x(active.first * FRAME_SECONDS) - trailWidth;
    context.rect(glowStart, top, x((active.last + 1) * FRAME_SECONDS) + trailWidth - glowStart, bottom - top);
    context.clip();
    context.shadowColor = matched ? 'rgba(141, 255, 236, .85)' : 'rgba(205, 185, 255, .8)';
    context.shadowBlur = 16;
    drawWave(matched ? '#d4fff7' : '#d8cbff', referenceNote);
    context.restore();
  }
  const voiceTrails = drawWave('#64dfc1', voiceNote);
  context.save();
  context.beginPath();
  for (let index = firstFrame; index < lastFrame; index += step) {
    const note = voiceNote(index);
    if (note !== null && note === Math.round(toNote(targets[index]))) {
      const start = x(index * FRAME_SECONDS);
      const end = x((index + step) * FRAME_SECONDS);
      context.rect(start, top, end - start, bottom - top);
    }
  }
  context.clip();
  drawWave('#4f9dff', voiceNote);
  context.restore();
  context.restore();
  if (showNoteLabels) {
    context.font = '700 13px "DM Sans Variable", system-ui';
    // Start labels are left-aligned so their left edge sits on the trail's first
    // sample; end labels are right-aligned so their right edge sits on its last.
    const labelOffset = trailWidth / 2 + 8;
    for (const [trails, color, offset] of [[referenceTrails, '#beb0ff', -labelOffset], [voiceTrails, '#64dfc1', labelOffset + 3]]) {
      for (const { start, end } of trails) {
        const sameNote = Math.round(start.note) === Math.round(end.note);
        const labels = sameNote ? [[start, 'left']] : [[start, 'left'], [end, 'right']];
        for (const [point, align] of labels) {
          const label = pitchName(440 * 2 ** ((point.note - 69) / 12));
          const labelWidth = context.measureText(label).width;
          const labelX = align === 'left'
            ? Math.max(left, Math.min(right - labelWidth, point.x))
            : Math.min(right, Math.max(left + labelWidth, point.x));
          const labelY = Math.max(top + 10, Math.min(bottom, point.y + offset));
          context.textAlign = align;
          context.fillStyle = color;
          context.fillText(label, labelX, labelY);
        }
      }
    }
  }
  if (duration) {
    const head = x(time);
    const beam = context.createLinearGradient(head - 14, 0, head + 14, 0);
    beam.addColorStop(0, 'rgba(247, 246, 252, 0)');
    beam.addColorStop(0.5, 'rgba(247, 246, 252, .13)');
    beam.addColorStop(1, 'rgba(247, 246, 252, 0)');
    context.fillStyle = beam;
    context.fillRect(head - 14, top, 28, bottom - top);
    context.fillStyle = '#f7f6fc';
    context.fillRect(head - 1.5, top, 3, bottom - top);
    context.beginPath();
    context.moveTo(head - 8, top - 10);
    context.lineTo(head + 8, top - 10);
    context.lineTo(head, top + 2);
    context.closePath();
    context.fill();
    drawHitEffects(context, effects, now, { head, y, left, top, right, bottom, trailWidth });
  }
  return effects.alive;
}
