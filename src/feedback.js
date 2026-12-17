// Turns a scoring summary into plain-language feedback for singers who don't
// know terms like cents, frames or sharp/flat.
import { SCORING } from './scoring.js';

export const CATEGORIES = Object.freeze([
  {
    key: 'matched',
    label: 'On pitch',
    points: 'Full points',
    description: 'Right on the melody note, or less than a third of a piano key away.',
  },
  {
    key: 'close',
    label: 'Close',
    points: 'Some points',
    description: 'A little off, but less than one piano key away. The closer you are, the more points you get.',
  },
  {
    key: 'off',
    label: 'Off',
    points: 'No points',
    description: 'One piano key or more away from the melody note.',
  },
  {
    key: 'missed',
    label: 'Silent',
    points: 'No points',
    description: 'The melody was playing but we heard no singing.',
  },
]);

const share = (count, total) => (total ? count / total : 0);

// Rounds shares to whole percentages that still add up to 100.
function wholePercents(counts) {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (!total) return counts.map(() => 0);
  const raw = counts.map((count) => (100 * count) / total);
  const result = raw.map(Math.floor);
  let left = 100 - result.reduce((sum, value) => sum + value, 0);
  const order = raw.map((value, index) => [value - Math.floor(value), index]).sort((a, b) => b[0] - a[0]);
  for (const [, index] of order) {
    if (left <= 0) break;
    result[index] += 1;
    left -= 1;
  }
  return result;
}

function counts(summary) {
  const close = summary.close ?? 0;
  return {
    matched: summary.matched,
    close,
    off: Math.max(0, summary.sharp + summary.flat - close),
    missed: summary.missed,
  };
}

export function breakdown(summary) {
  const values = counts(summary);
  const percents = wholePercents(CATEGORIES.map(({ key }) => values[key]));
  return CATEGORIES.map((category, index) => ({ ...category, count: values[category.key], percent: percents[index] }));
}

export function verdict(score) {
  if (score === null || score === undefined) return null;
  if (score >= 90) return { title: 'Excellent', detail: 'You stayed right on the melody almost the whole way.' };
  if (score >= 75) return { title: 'Great job', detail: 'Most of your notes landed on the melody.' };
  if (score >= 60) return { title: 'Good', detail: 'You were on the melody a lot of the time, with a few slips.' };
  if (score >= 40) return { title: 'Getting there', detail: 'About half of your singing matched the melody. The tips below show what to work on.' };
  return { title: 'Keep practicing', detail: 'Much of the melody was missed or off pitch. Practice mode at a slower speed is a good place to start.' };
}

// Where the score came from, in points out of 100.
export function points(summary) {
  if (summary.score === null || !summary.assessableFrames) return null;
  const onPitch = Math.min(summary.score, Math.round((100 * summary.matched) / summary.assessableFrames));
  return { onPitch, partial: summary.score - onPitch, lost: 100 - summary.score, total: summary.score };
}

export function withheldReason(summary, { minimumTargetFrames = SCORING.minimumTargetFrames } = {}) {
  if (summary.score !== null) return null;
  if (!summary.targetFrames) return 'There is no clear melody here to compare your singing with.';
  if (summary.targetFrames < minimumTargetFrames) return 'This part has too little melody to give a fair score. Try a longer section.';
  return `We could only hear you clearly for ${Math.round(summary.coverage * 100)}% of the melody, and a fair score needs at least ${Math.round(SCORING.minimumCoverage * 100)}%. `
    + 'Move closer to the mic, use headphones so the music does not leak in, and sing out a little louder.';
}

export function tips(summary) {
  if (!summary.assessableFrames) return [];
  const { matched, close, off, missed } = counts(summary);
  const total = summary.assessableFrames;
  const offPitch = summary.sharp + summary.flat;
  const result = [];

  if (share(missed, total) >= 0.15) {
    result.push(`You were silent for ${Math.round(share(missed, total) * 100)}% of the melody. Keep singing through each phrase: `
      + 'coming in late or dropping the ends of lines costs points. Watch the timeline to see when the next note starts.');
  }
  if (share(offPitch, total) >= 0.15) {
    if (summary.flat >= 2 * summary.sharp) {
      result.push('When you missed a note, you were usually too low (called "flat"). Aim a little higher: '
        + 'a fuller breath and thinking of the note as "above" you both help.');
    } else if (summary.sharp >= 2 * summary.flat) {
      result.push('When you missed a note, you were usually too high (called "sharp"). Relax and let the note settle lower: '
        + 'pushing harder tends to push the pitch up.');
    } else {
      result.push('Your misses went both too high and too low. In Practice mode, slow the song down and match '
        + 'each note on its own before joining them up.');
    }
  }
  if (close >= off && share(close, total) >= 0.15) {
    result.push('Lots of your notes were close but not quite there. Hold each note steady and listen for it to '
      + '"lock in" with the recording.');
  }
  const unheard = share(summary.uncertain, summary.targetFrames);
  if (summary.score !== null && unheard >= 0.15) {
    result.push(`We couldn't hear you clearly for ${Math.round(unheard * 100)}% of the melody. `
      + 'Headphones and a quieter room help more of your singing count.');
  }
  if (!result.length && share(matched, total) >= 0.85) {
    result.push('Excellent control. Try a harder song, or sing this one without the guide vocal.');
  }
  return result.slice(0, 3);
}

// A short label for one section card.
export function describeSection(section) {
  if (section.score === null) {
    return {
      tone: 'unknown',
      label: section.targetFrames < SCORING.minimumSectionTargetFrames ? 'Too little melody to judge' : "Couldn't hear you clearly",
    };
  }
  const total = section.assessableFrames;
  const tone = section.score >= 85 ? 'good' : section.score >= 65 ? 'okay' : 'weak';
  if (section.score >= 85) return { tone, label: 'On pitch' };
  if (share(section.missed, total) >= 0.4) return { tone, label: 'Mostly silent' };
  const offPitch = section.sharp + section.flat;
  if (share(offPitch, total) >= 0.25 && section.flat >= 2 * section.sharp) return { tone, label: 'Often too low' };
  if (share(offPitch, total) >= 0.25 && section.sharp >= 2 * section.flat) return { tone, label: 'Often too high' };
  if (section.score >= 65) return { tone, label: 'Mostly on pitch' };
  return { tone, label: 'Some notes high, some low' };
}

// The lowest-scoring sections worth repeating, in song order.
export function weakestSections(sections, { limit = 2, below = 65 } = {}) {
  return sections
    .filter((section) => section.score !== null && section.score < below)
    .sort((a, b) => a.score - b.score || a.start - b.start)
    .slice(0, limit)
    .sort((a, b) => a.start - b.start);
}
