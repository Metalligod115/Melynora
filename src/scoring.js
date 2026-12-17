export const FRAME_SECONDS = 0.05;

export const SCORING = Object.freeze({
  fullCreditCents: 35,
  partialCreditCents: 100,
  minimumCoverage: 0.65,
  minimumTargetFrames: 20,
  minimumSectionTargetFrames: 8,
  sectionSeconds: 4,
});

const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];

function hasPitch(hz) {
  return Number.isFinite(hz) && hz > 0;
}

export function quantizePitch(hz) {
  if (!hasPitch(hz)) return null;
  return 440 * 2 ** (Math.round(12 * Math.log2(hz / 440)) / 12);
}

export function comparePitch(userHz, targetHz) {
  if (!hasPitch(userHz) || !hasPitch(targetHz)) return null;
  const cents = 1200 * (Math.log2(userHz) - Math.log2(targetHz));
  return cents - 1200 * Math.round(cents / 1200);
}

export function pitchName(hz) {
  if (!hasPitch(hz)) return '—';
  const note = Math.round(69 + 12 * Math.log2(hz / 440));
  const name = NOTE_NAMES[((note % 12) + 12) % 12];
  return `${name}${Math.floor(note / 12) - 1}`;
}

function summarizeRange(targets, samples, start, end, minimumTargetFrames) {
  // Both bounds apply to the frame center, with an exclusive end.
  const first = Math.max(0, Math.ceil(start / FRAME_SECONDS - 0.5 - 1e-9));
  const last = Math.min(targets.length, Math.ceil(end / FRAME_SECONDS - 0.5 - 1e-9));
  const result = {
    targetFrames: 0,
    assessableFrames: 0,
    missed: 0,
    sharp: 0,
    flat: 0,
    matched: 0,
    // Off-pitch frames within partial-credit range (a subset of sharp + flat).
    close: 0,
    partialCredit: 0,
    uncertain: 0,
    coverage: 0,
    score: null,
  };
  let credit = 0;

  for (let index = first; index < last; index += 1) {
    const target = targets[index];
    if (!hasPitch(target)) continue;
    result.targetFrames += 1;
    const sample = samples[index];

    if (sample?.status === 'silent') {
      result.assessableFrames += 1;
      result.missed += 1;
      continue;
    }

    const cents = sample?.status === 'voiced' ? comparePitch(sample.hz, target) : null;
    if (cents === null) {
      result.uncertain += 1;
      continue;
    }

    result.assessableFrames += 1;
    const distance = Math.abs(cents);
    if (distance <= SCORING.fullCreditCents) {
      result.matched += 1;
      credit += 1;
    } else {
      if (cents > 0) result.sharp += 1;
      else result.flat += 1;
      const partialRange = SCORING.partialCreditCents - SCORING.fullCreditCents;
      const partial = Math.max(0, (SCORING.partialCreditCents - distance) / partialRange);
      if (distance < SCORING.partialCreditCents) result.close += 1;
      result.partialCredit += partial;
      credit += partial;
    }
  }

  if (result.targetFrames) result.coverage = result.assessableFrames / result.targetFrames;
  if (result.targetFrames >= minimumTargetFrames && result.coverage >= SCORING.minimumCoverage) {
    result.score = Math.round(100 * credit / result.assessableFrames);
  }
  return result;
}

export function summarize(targets, samples, { start = 0, end = targets.length * FRAME_SECONDS } = {}) {
  const limit = targets.length * FRAME_SECONDS;
  const from = Math.min(limit, Math.max(0, start));
  const to = Math.min(limit, Math.max(from, end));
  const sections = [];
  for (let sectionStart = from; sectionStart < to; sectionStart += SCORING.sectionSeconds) {
    const sectionEnd = Math.min(to, sectionStart + SCORING.sectionSeconds);
    sections.push({
      start: sectionStart,
      end: sectionEnd,
      ...summarizeRange(targets, samples, sectionStart, sectionEnd, SCORING.minimumSectionTargetFrames),
    });
  }
  return { ...summarizeRange(targets, samples, from, to, SCORING.minimumTargetFrames), sections };
}
