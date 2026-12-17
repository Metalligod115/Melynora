import { comparePitch, FRAME_SECONDS, pitchName } from './scoring.js';

const toNote = (hz) => 69 + 12 * Math.log2(hz / 440);

export const TIMELINE_PLOT_LEFT = 42;
export const TIMELINE_PLOT_RIGHT_INSET = 18;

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
  const compact = width < 460;
  const top = 20;
  const bottom = height - 31;
  const x = (seconds) => left + Math.min(1, Math.max(0, (seconds - windowStart) / windowLength)) * (right - left);
  const y = (note) => bottom - (note - low) / (high - low) * (bottom - top);
  context.font = '500 11px "DM Sans Variable", system-ui';
  context.textAlign = 'right';
  context.textBaseline = 'middle';

  if (loop) {
    context.fillStyle = '#28223a';
    context.fillRect(x(loop.start), top, x(loop.end) - x(loop.start), bottom - top);
  }
  let previousRow = Infinity;
  for (let note = low; note <= high; note++) {
    const row = Math.round(y(note));
    const label = pitchName(440 * 2 ** ((note - 69) / 12));
    if (label.includes('♯') || previousRow - row < 12) continue;
    previousRow = row;
    context.fillStyle = '#292935';
    context.fillRect(left, row, right - left, 1);
    context.fillStyle = '#a3a2b7';
    context.fillText(label, left - 11, row);
  }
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
      const startX = x(index * FRAME_SECONDS);
      if (!previous) context.moveTo(startX, point.y);
      else context.quadraticCurveTo(previous.x, previous.y, (previous.x + point.x) / 2, (previous.y + point.y) / 2);
      previous = point;
      const labeledPoint = { ...point, note };
      if (!segment) {
        // The stroke begins at the frame's leading edge, not the sample midpoint,
        // so the start label is anchored there to line up with the trail.
        segment = { start: { ...labeledPoint, x: startX }, end: labeledPoint };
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
  drawWave('#8dffec', voiceNote);
  context.restore();
  context.restore();
  if (showNoteLabels) {
    context.font = 'bold 11px system-ui';
    // Start labels are left-aligned so their left edge sits on the trail's first
    // sample; end labels are right-aligned so their right edge sits on its last.
    for (const [trails, color, offset] of [[referenceTrails, '#beb0ff', -7], [voiceTrails, '#64dfc1', 14]]) {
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
    const head = Math.round(x(time));
    context.fillStyle = '#f7f6fc';
    context.fillRect(head - 1, top, 2, bottom - top);
    context.beginPath();
    context.moveTo(head - 6, top - 8);
    context.lineTo(head + 6, top - 8);
    context.lineTo(head, top + 1);
    context.fill();
  }
}
