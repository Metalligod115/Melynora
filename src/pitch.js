const LOWEST_HZ = 55;
const HIGHEST_HZ = 1200;
const RANGE_EDGE_TOLERANCE = 2 ** (2 / 1200);
const MINIMUM_RMS = 0.002;
const MAXIMUM_NORMALIZED_DIFFERENCE = 0.18;

export function analyzePitch(samples, sampleRate) {
  const unavailable = { hz: null, clarity: 0, rms: 0, clipped: false };
  if (!samples?.length || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return unavailable;
  }

  let sum = 0;
  let sumOfSquares = 0;
  let clippedSamples = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample)) return unavailable;
    sum += sample;
    sumOfSquares += sample * sample;
    if (Math.abs(sample) >= 0.985) clippedSamples += 1;
  }

  const mean = sum / samples.length;
  const rms = Math.sqrt(Math.max(0, sumOfSquares / samples.length - mean * mean));
  const clipped = clippedSamples / samples.length >= 0.02;
  const unvoiced = { ...unavailable, rms, clipped };
  if (clipped || rms < MINIMUM_RMS) return unvoiced;

  const minimumLag = Math.max(2, Math.floor(sampleRate / HIGHEST_HZ));
  const maximumLag = Math.min(Math.ceil(sampleRate / LOWEST_HZ), Math.floor(samples.length / 3));
  if (minimumLag >= maximumLag) return unvoiced;

  // Compare the same number of samples at every lag. Shorter comparisons for
  // longer lags would otherwise make octave and subharmonic errors more likely.
  const comparisonLength = samples.length - maximumLag - 1;
  let cumulativeDifference = 0;
  let previous = 1;
  let beforePrevious = 1;
  let previousDifference = 0;
  let beforePreviousDifference = 0;
  let bestDifference = 1;

  for (let lag = 1; lag <= maximumLag + 1; lag += 1) {
    let difference = 0;
    for (let index = 0; index < comparisonLength; index += 1) {
      const delta = samples[index] - samples[index + lag];
      difference += delta * delta;
    }
    cumulativeDifference += difference;
    const normalized = cumulativeDifference ? difference * lag / cumulativeDifference : 1;
    const candidateLag = lag - 1;

    if (candidateLag >= minimumLag) {
      bestDifference = Math.min(bestDifference, previous);
      if (previous < MAXIMUM_NORMALIZED_DIFFERENCE && previous <= beforePrevious && previous < normalized) {
        // Fit the raw trough so lag normalization does not skew high notes sharp.
        const curvature = beforePreviousDifference + difference - 2 * previousDifference;
        const offset = (beforePreviousDifference - difference) / (2 * curvature);
        const period = candidateLag + (curvature > 0 && Math.abs(offset) <= 1 ? offset : 0);
        const hz = sampleRate / period;
        if (hz >= LOWEST_HZ / RANGE_EDGE_TOLERANCE && hz <= HIGHEST_HZ * RANGE_EDGE_TOLERANCE) {
          return { hz: Math.max(LOWEST_HZ, Math.min(HIGHEST_HZ, hz)), clarity: 1 - previous, rms, clipped };
        }
      }
    }

    beforePrevious = previous;
    previous = normalized;
    beforePreviousDifference = previousDifference;
    previousDifference = difference;
  }

  return { ...unvoiced, clarity: 1 - bestDifference };
}
