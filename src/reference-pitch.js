const LOWEST_HZ = 55;
const HIGHEST_HZ = 1200;
const COMPARISON_SECONDS = 0.024;
const MINIMUM_RMS = 0.00015;
const MINIMUM_CORRELATION = 0.68;
// Weaker peaks are kept as candidates for the tracker, which can recover a
// lead partly masked by accompaniment when its neighbors agree.
const CANDIDATE_CORRELATION = 0.45;
const MAXIMUM_CANDIDATES = 6;
const LONGER_PERIOD_PENALTY = 0.11;
const RANGE_TOLERANCE = 2 ** (5 / 1200);

// Returns the single best pitch for a frame, or null when no period is clear.
export function createReferencePitchDetector(sampleRate) {
  const detectCandidates = createReferenceCandidateDetector(sampleRate);
  return function detect(samples, center) {
    return detectCandidates(samples, center).find(({ clarity }) => clarity >= MINIMUM_CORRELATION)?.hz ?? null;
  };
}

// Returns every plausible period in a frame, best first, as
// { hz, clarity, cost }. Lower cost is better; it already includes the
// preference for shorter periods when multiples fit equally well.
export function createReferenceCandidateDetector(sampleRate) {
  const lagRate = 2 * sampleRate;
  const minimumLag = Math.max(4, Math.floor(lagRate / HIGHEST_HZ));
  const maximumLag = Math.ceil(lagRate / LOWEST_HZ);
  const comparisonLength = Math.round(COMPARISON_SECONDS * sampleRate);
  const correlations = new Float64Array(maximumLag + 2);
  const filtered = new Float32Array(2 * (comparisonLength + Math.ceil((maximumLag + 1) / 2) + 1));

  return function detect(samples, center) {
    // Keep the midpoint of each compared pair on the frame clock. The full
    // support grows by one period for low voices without delaying their pitch.
    const radius = Math.min(center, samples.length - center);
    const lastLag = Math.min(maximumLag, 2 * (comparisonLength - 2), 2 * radius - 2);
    if (lastLag <= minimumLag) return [];

    // Include the neighboring even sample at the edge for half-sample lags.
    const lagSpan = Math.ceil((lastLag + 1) / 2) + 1;
    const length = Math.min(comparisonLength, 2 * radius - lagSpan);
    const minimumEnergy = length * MINIMUM_RMS ** 2;
    const frameStart = center - Math.floor((length + lagSpan) / 2);
    const frameEnd = frameStart + length + lagSpan;
    // Suppress high-frequency noise and harmonics near Nyquist, where
    // comparing integer lags poorly approximates a fractional period.
    for (let index = frameStart; index < frameEnd; index += 1) {
      const left = Math.max(0, index - 2);
      const right = Math.min(samples.length - 1, index + 2);
      filtered[2 * (index - frameStart)] = (
        samples[left] + 4 * samples[Math.max(0, index - 1)] + 6 * samples[index]
        + 4 * samples[Math.min(samples.length - 1, index + 1)] + samples[right]
      ) / 16;
    }
    // Cubic interpolation lets high notes compete with longer periods at
    // half-sample lags, without doubling the samples in each comparison.
    const lastSample = 2 * (frameEnd - frameStart - 1);
    for (let index = 0; index < lastSample; index += 2) {
      filtered[index + 1] = (
        9 * (filtered[index] + filtered[index + 2])
        - filtered[Math.max(0, index - 2)] - filtered[Math.min(lastSample, index + 4)]
      ) / 16;
    }
    for (let lag = minimumLag - 1; lag <= lastLag + 1; lag += 1) {
      const start = 2 * (center - Math.floor((length + lag / 2) / 2) - frameStart);
      const end = start + 2 * length;
      let sumA = 0;
      let sumB = 0;
      let squaresA = 0;
      let squaresB = 0;
      let products = 0;
      for (let index = start; index < end; index += 2) {
        const a = filtered[index];
        const b = filtered[index + lag];
        sumA += a;
        sumB += b;
        squaresA += a * a;
        squaresB += b * b;
        products += a * b;
      }

      const varianceA = squaresA - sumA * sumA / length;
      const varianceB = squaresB - sumB * sumB / length;
      // Normalizing both sides compensates for changing vocal amplitude.
      correlations[lag] = varianceA >= minimumEnergy && varianceB >= minimumEnergy
        ? (products - sumA * sumB / length) / Math.sqrt(varianceA * varianceB)
        : 0;
    }

    const candidates = [];
    for (let lag = minimumLag; lag <= lastLag; lag += 1) {
      const left = correlations[lag - 1];
      const peak = correlations[lag];
      const right = correlations[lag + 1];
      if (peak < CANDIDATE_CORRELATION || peak < left || peak <= right) continue;

      const curvature = 2 * peak - left - right;
      const offset = (right - left) / (2 * curvature);
      const period = lag + offset;
      const hz = lagRate / period;
      if (hz < LOWEST_HZ / RANGE_TOLERANCE || hz > HIGHEST_HZ * RANGE_TOLERANCE) continue;

      const clarity = Math.min(1, peak + curvature * offset * offset / 2);
      // Favor a shorter period when multiples fit equally well, while allowing
      // a longer period to win when it explains a weak fundamental.
      const cost = Math.sqrt(1 - clarity) + LONGER_PERIOD_PENALTY * Math.log2(period / minimumLag);
      candidates.push({ hz: Math.max(LOWEST_HZ, Math.min(HIGHEST_HZ, hz)), clarity, cost });
    }
    candidates.sort((a, b) => a.cost - b.cost);
    if (candidates.length > MAXIMUM_CANDIDATES) candidates.length = MAXIMUM_CANDIDATES;
    return candidates;
  };
}
