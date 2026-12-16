import { comparePitch, FRAME_SECONDS, pitchName } from './scoring.js';

const toNote = (hz) => 69 + 12 * Math.log2(hz / 440);

export const TIMELINE_PLOT_LEFT = 35;
export const TIMELINE_PLOT_RIGHT_INSET = 12;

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

export function drawTimeline(canvas, { duration, time, targets, samples, range, loop, snippetLength = 5, showNoteLabels = true }) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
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
  const [low, high] = visibleTargets.some(Boolean) ? pitchRange(visibleTargets) : range;
  const left = TIMELINE_PLOT_LEFT;
  const right = width - TIMELINE_PLOT_RIGHT_INSET;
  const top = 15;
  const bottom = height - 22;
  const x = (seconds) => left + Math.min(1, Math.max(0, (seconds - windowStart) / windowLength)) * (right - left);
  const y = (note) => bottom - (note - low) / (high - low) * (bottom - top);
  context.font = '11px system-ui';

  if (loop) {
    context.fillStyle = '#24233a';
    context.fillRect(x(loop.start), top, x(loop.end) - x(loop.start), bottom - top);
  }
  const gridStep = Math.max(2, Math.ceil((high - low) / 7));
  for (let note = low; note <= high; note += gridStep) {
    const row = y(note);
    context.fillStyle = '#292c36';
    context.fillRect(left, row, right - left, 1);
    context.fillStyle = '#a9acb8';
    context.fillText(pitchName(440 * 2 ** ((note - 69) / 12)), 8, row + 4);
  }
  for (let index = 0; index <= 8; index += 1) {
    const column = left + (right - left) * index / 8;
    context.fillStyle = '#292c36';
    context.fillRect(column, top, 1, bottom - top);
    if (duration && index % 2 === 0) {
      context.fillStyle = '#a9acb8';
      context.textAlign = index === 8 ? 'right' : 'left';
      context.fillText(`${Number((windowStart + windowLength * index / 8).toFixed(1))}s`, column, bottom + 15);
    }
  }

  const step = Math.max(1, Math.floor((lastFrame - firstFrame) / width));
  context.save();
  context.beginPath();
  context.rect(left, top, right - left, bottom - top);
  context.clip();
  function drawWave(color, noteAt) {
    context.strokeStyle = color;
    context.lineWidth = 3;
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
      const point = { x: x((index + step / 2) * FRAME_SECONDS), y: y(note) };
      if (!previous) context.moveTo(x(index * FRAME_SECONDS), point.y);
      else context.quadraticCurveTo(previous.x, previous.y, (previous.x + point.x) / 2, (previous.y + point.y) / 2);
      previous = point;
      const labeledPoint = { ...point, note };
      if (!segment) {
        segment = { start: labeledPoint, end: labeledPoint };
        segments.push(segment);
      } else segment.end = labeledPoint;
    }
    if (previous) context.lineTo(previous.x, previous.y);
    context.stroke();
    return segments;
  }
  const referenceTrails = drawWave('#beb0ff', (index) => targets[index] ? toNote(targets[index]) : null);
  const voiceNote = (index) => {
    const target = targets[index];
    const cents = comparePitch(samples[index]?.hz, target);
    return cents === null ? null : Math.round(toNote(target) + cents / 100);
  };
  const voiceTrails = drawWave('#d5f78b', voiceNote);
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
  drawWave('#57b9ff', voiceNote);
  context.restore();
  context.restore();
  if (showNoteLabels) {
    context.font = 'bold 11px system-ui';
    context.textAlign = 'left';
    for (const [trails, color, offset] of [[referenceTrails, '#beb0ff', -7], [voiceTrails, '#d5f78b', 14]]) {
      for (const { start, end } of trails) {
        const points = Math.round(start.note) === Math.round(end.note) ? [start] : [start, end];
        for (const point of points) {
          const label = pitchName(440 * 2 ** ((point.note - 69) / 12));
          const labelX = Math.max(left, Math.min(right - context.measureText(label).width, point.x + 4));
          const labelY = Math.max(top + 10, Math.min(bottom, point.y + offset));
          context.fillStyle = color;
          context.fillText(label, labelX, labelY);
        }
      }
    }
  }
  if (duration) {
    context.fillStyle = '#e5eccd';
    context.fillRect(x(time), top, 1.5, bottom - top);
  }
}
