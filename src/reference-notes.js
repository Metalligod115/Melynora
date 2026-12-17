// Turns a continuous reference pitch track into sung notes. Rounding each
// frame separately makes vibrato, scoops and slightly flat singing flicker
// between neighboring semitones; instead each voiced run is split into notes
// that each hold one semitone, and every frame of a note gets that pitch.

export const NOTES = Object.freeze({
  // Cost of starting another note inside a voiced run, in semitones of
  // accumulated deviation. Higher values merge more ornaments into one note.
  newNoteCost: 0.5,
  // Deviation from a note within this many semitones costs nothing, so
  // vibrato peaks and slightly sharp or flat singing do not split a note.
  inTuneSemitones: 0.15,
  // A frame's deviation from its note counts at most this much, so a brief
  // scoop cannot pull the whole note or force a split.
  maximumDeviation: 1.25,
  // Frames whose pitch moves faster than this many semitones per frame are
  // in a slide between notes. They count for less, so a quick slide joins the
  // notes on either side instead of becoming a note of its own.
  slideSemitonesPerFrame: 0.8,
  slideWeight: 0.35,
  // Frames about an octave away from the pitch around them are folded back,
  // since a voice does not leap an octave and straight back within a note.
  octaveWindowFrames: 4,
  // The tuning offset is applied only when enough frames agree on it.
  minimumTuningFrames: 40,
  minimumTuningConcentration: 0.25,
  // Shortest note, in frames. A single frame is usually the middle of a slide
  // between two notes rather than a note of its own.
  minimumNoteFrames: 2,
  // Longest note the search considers, in frames. Longer held notes are split
  // into consecutive notes of the same pitch, which is harmless.
  maximumNoteFrames: 400,
});

const toMidi = (hz) => 69 + 12 * Math.log2(hz / 440);
const toHz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const hasPitch = (hz) => Number.isFinite(hz) && hz > 0;

// Recordings are not always tuned to A440. The circular mean of each frame's
// distance from the nearest semitone estimates how far the whole recording
// sits from the grid, in semitones between -0.5 and 0.5.
export function estimateTuning(targets, settings = NOTES) {
  let sine = 0;
  let cosine = 0;
  let count = 0;
  for (const hz of targets) {
    if (!hasPitch(hz)) continue;
    const angle = 2 * Math.PI * toMidi(hz);
    sine += Math.sin(angle);
    cosine += Math.cos(angle);
    count += 1;
  }
  if (count < settings.minimumTuningFrames) return 0;
  if (Math.hypot(sine, cosine) / count < settings.minimumTuningConcentration) return 0;
  return Math.atan2(sine, cosine) / (2 * Math.PI);
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function foldOctaveErrors(midi, settings) {
  const radius = settings.octaveWindowFrames;
  return midi.map((value, index) => {
    const around = median(midi.slice(Math.max(0, index - radius), index + radius + 1));
    const octaves = Math.round((value - around) / 12);
    return octaves && Math.abs(value - 12 * octaves - around) < 3 ? value - 12 * octaves : value;
  });
}

// Splits one voiced run (MIDI values) into notes with the fewest changes that
// still fit the sung pitch, by dynamic programming over every split point.
function segmentRun(run, settings) {
  const midi = foldOctaveErrors(run, settings);
  const length = midi.length;
  const weights = midi.map((_, index) => {
    const first = Math.max(0, index - 1);
    const last = Math.min(length - 1, index + 1);
    const slope = last > first ? Math.abs(midi[last] - midi[first]) / (last - first) : 0;
    return slope > settings.slideSemitonesPerFrame ? settings.slideWeight : 1;
  });
  let low = Infinity;
  let high = -Infinity;
  for (const value of midi) {
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const lowestNote = Math.round(low);
  const noteCount = Math.round(high) - lowestNote + 1;
  // prefix[note][i] is the weighted deviation of frames 0..i-1 from that note.
  const prefix = Array.from({ length: noteCount }, (_, offset) => {
    const sums = new Float64Array(length + 1);
    for (let index = 0; index < length; index += 1) {
      const deviation = Math.abs(midi[index] - (lowestNote + offset)) - settings.inTuneSemitones;
      sums[index + 1] = sums[index] + weights[index] * Math.min(settings.maximumDeviation, Math.max(0, deviation));
    }
    return sums;
  });

  const best = new Float64Array(length + 1);
  const start = new Int32Array(length + 1);
  const note = new Int32Array(length + 1);
  // A run too short for two notes is a single note.
  const shortest = Math.min(settings.minimumNoteFrames, length);
  best.fill(Infinity, 1);
  for (let end = shortest; end <= length; end += 1) {
    for (let first = Math.max(0, end - settings.maximumNoteFrames); first <= end - shortest; first += 1) {
      const before = best[first] + settings.newNoteCost;
      if (before >= best[end]) continue;
      for (let offset = 0; offset < noteCount; offset += 1) {
        const cost = before + prefix[offset][end] - prefix[offset][first];
        if (cost < best[end]) {
          best[end] = cost;
          start[end] = first;
          note[end] = lowestNote + offset;
        }
      }
    }
  }

  const notes = [];
  for (let end = length; end > 0; end = start[end]) notes.push({ start: start[end], end, midi: note[end] });
  return notes.reverse();
}

// targets: Hz or null per frame. Returns per-frame note pitches (Hz or null),
// the note list with frame bounds, and the tuning offset in cents.
export function buildReferenceNotes(targets, settings = NOTES) {
  const tuning = estimateTuning(targets, settings);
  const noteTargets = new Array(targets.length).fill(null);
  const notes = [];
  let runStart = -1;
  for (let index = 0; index <= targets.length; index += 1) {
    const voiced = index < targets.length && hasPitch(targets[index]);
    if (voiced && runStart < 0) runStart = index;
    if (voiced || runStart < 0) continue;

    const midi = targets.slice(runStart, index).map((hz) => toMidi(hz) - tuning);
    for (const segment of segmentRun(midi, settings)) {
      const startFrame = runStart + segment.start;
      const endFrame = runStart + segment.end;
      const hz = toHz(segment.midi + tuning);
      const previous = notes.at(-1);
      // Merge same-pitch neighbors that touch, such as a long held note.
      if (previous && previous.endFrame === startFrame && previous.midi === segment.midi) previous.endFrame = endFrame;
      else notes.push({ startFrame, endFrame, midi: segment.midi, hz });
      noteTargets.fill(hz, startFrame, endFrame);
    }
    runStart = -1;
  }
  return { targets: noteTargets, notes, tuningCents: 100 * tuning };
}
