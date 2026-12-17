// Chooses one pitch candidate (or silence) per frame with a Viterbi search, so
// a frame's choice also depends on its neighbors. A sung line moves smoothly,
// so a candidate that continues the line can beat a slightly clearer one from
// the accompaniment, and a weak frame inside a phrase can stay voiced.

export const TRACKING = Object.freeze({
  // Cost of calling a frame silent. A candidate's own cost is sqrt(1 - clarity)
  // plus a small penalty for longer periods, so 0.6 matches a clarity of about
  // 0.64 on its own; continuity can lower the bar inside a phrase.
  unvoicedCost: 0.6,
  // Cost of starting or ending a voiced run.
  voicingChangeCost: 0.2,
  // Pitch movement between frames that costs nothing (vibrato, small slides).
  freeSemitones: 1,
  // Cost per further semitone of movement between consecutive frames. It stays
  // small: an extra octave penalty made the tracker hold a wrong octave for a
  // whole note when bass doubled the voice an octave lower.
  semitoneCost: 0.03,
});

const toSemitones = (hz) => 12 * Math.log2(hz / 440);

function transitionCost(from, to, settings) {
  return Math.max(0, Math.abs(from - to) - settings.freeSemitones) * settings.semitoneCost;
}

// frames: an array where each entry is a list of { hz, clarity, cost } candidates for
// that frame (an empty list or null means the frame cannot be voiced).
// Returns an array of Hz values or null, one per frame.
export function trackPitch(frames, settings = TRACKING) {
  const count = frames.length;
  const path = new Array(count).fill(null);
  if (!count) return path;

  // Per frame, state 0 is silence and state k > 0 is candidate k - 1.
  const back = new Array(count);
  const chosen = new Array(count);
  let previousSemitones = [];
  let previousCosts = [0];
  for (let index = 0; index < count; index += 1) {
    const candidates = frames[index] ?? [];
    // Normalize the long-period penalty within the frame so it ranks the
    // candidates without making low voices look less voiced than high ones.
    let shortestPenalty = Infinity;
    for (const { clarity, cost } of candidates) shortestPenalty = Math.min(shortestPenalty, cost - Math.sqrt(1 - clarity));
    const semitones = candidates.map(({ hz }) => toSemitones(hz));
    const costs = new Float64Array(candidates.length + 1);
    const from = new Int32Array(candidates.length + 1);

    // Silence: from silence, or from any voiced state with a voicing change.
    let best = previousCosts[0];
    let bestFrom = 0;
    for (let state = 1; state < previousCosts.length; state += 1) {
      const cost = previousCosts[state] + settings.voicingChangeCost;
      if (cost < best) { best = cost; bestFrom = state; }
    }
    costs[0] = best + settings.unvoicedCost;
    from[0] = bestFrom;

    for (let candidate = 0; candidate < candidates.length; candidate += 1) {
      const emission = candidates[candidate].cost - shortestPenalty;
      let stateBest = previousCosts[0] + (index ? settings.voicingChangeCost : 0);
      let stateFrom = 0;
      for (let state = 1; state < previousCosts.length; state += 1) {
        const cost = previousCosts[state] + transitionCost(previousSemitones[state - 1], semitones[candidate], settings);
        if (cost < stateBest) { stateBest = cost; stateFrom = state; }
      }
      costs[candidate + 1] = stateBest + emission;
      from[candidate + 1] = stateFrom;
    }

    back[index] = from;
    previousSemitones = semitones;
    previousCosts = costs;
    chosen[index] = candidates;
  }

  let state = 0;
  for (let candidate = 1; candidate < previousCosts.length; candidate += 1) {
    if (previousCosts[candidate] < previousCosts[state]) state = candidate;
  }
  for (let index = count - 1; index >= 0; index -= 1) {
    path[index] = state ? chosen[index][state - 1].hz : null;
    state = back[index][state];
  }
  return path;
}
