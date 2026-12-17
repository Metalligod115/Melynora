import { trackPitch } from './pitch-tracker.js';
import { createReferenceCandidateDetector } from './reference-pitch.js';
import { FRAME_SECONDS } from './scoring.js';

const ANALYSIS_SAMPLE_RATE = 12000;
const RUMBLE_CUTOFF_HZ = 110;
const LEVEL_WINDOW_SECONDS = 0.022;
const LEVEL_NEIGHBORHOOD_FRAMES = Math.round(0.4 / FRAME_SECONDS);
const MINIMUM_LOCAL_ENERGY_RATIO = 0.12 ** 2;
const MAXIMUM_ADJACENT_CENTS = 260;

function downsample(samples, sampleRate, analysisSampleRate) {
  if (sampleRate === analysisSampleRate) return samples;
  const inputPerSample = sampleRate / analysisSampleRate;
  const reduced = new Float32Array(Math.floor(samples.length / inputPerSample));
  let first = 0;
  for (let index = 0; index < reduced.length; index += 1) {
    const last = Math.floor((index + 1) * inputPerSample);
    let sum = 0;
    for (let cursor = first; cursor < last; cursor += 1) sum += samples[cursor];
    reduced[index] = sum / (last - first);
    first = last;
  }
  return reduced;
}

function hasNearbyPitch(pitch, neighbor) {
  return neighbor != null && Math.abs(1200 * Math.log2(pitch / neighbor)) <= MAXIMUM_ADJACENT_CENTS;
}

function removeRumble(samples, sampleRate) {
  const filtered = new Float32Array(samples.length);
  const feedback = Math.exp(-2 * Math.PI * RUMBLE_CUTOFF_HZ / sampleRate);
  const gain = (1 + feedback) / 2;
  let previousInput = samples[0] || 0;
  let previousOutput = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const input = samples[index];
    if (!Number.isFinite(input)) {
      filtered[index] = NaN;
      previousInput = 0;
      previousOutput = 0;
      continue;
    }
    previousOutput = gain * (input - previousInput) + feedback * previousOutput;
    previousInput = input;
    filtered[index] = previousOutput;
  }
  return filtered;
}

function meanSquare(samples, center, radius) {
  const start = Math.max(0, center - radius);
  const end = Math.min(samples.length, center + radius);
  let energy = 0;
  for (let index = start; index < end; index += 1) energy += samples[index] * samples[index];
  return energy / (end - start) || 0;
}

export function prepareReference({ samples, sampleRate, duration }, onProgress = () => {}) {
  if (!(samples instanceof Float32Array) || !samples.length || !Number.isFinite(sampleRate) ||
      sampleRate <= 0 || !Number.isFinite(duration) || duration <= 0) {
    throw new Error('The lead track has no usable audio. Choose a different recording and try again.');
  }

  const startedAt = performance.now();
  const audioSeconds = Math.min(duration, samples.length / sampleRate);
  const analysisSampleRate = Math.min(sampleRate, ANALYSIS_SAMPLE_RATE);
  const reduced = removeRumble(downsample(samples, sampleRate, analysisSampleRate), analysisSampleRate);
  const detectCandidates = createReferenceCandidateDetector(analysisSampleRate);
  const levelRadius = Math.max(1, Math.round(LEVEL_WINDOW_SECONDS * analysisSampleRate / 2));
  const totalFrames = Math.ceil(audioSeconds / FRAME_SECONDS);
  const candidates = new Array(totalFrames).fill(null);
  const energies = new Float64Array(totalFrames);
  let lastUpdate = startedAt;

  for (let index = 0; index < totalFrames; index += 1) {
    const center = (index + 0.5) * FRAME_SECONDS;
    if (center >= audioSeconds) break;
    const sampleIndex = Math.round(center * analysisSampleRate);
    energies[index] = meanSquare(reduced, sampleIndex, levelRadius);
    candidates[index] = detectCandidates(reduced, sampleIndex);

    const now = performance.now();
    if (now - lastUpdate >= 100) {
      onProgress(index / totalFrames);
      lastUpdate = now;
    }
  }

  const audibleCandidates = candidates.map((frame, index) => {
    if (!frame?.length) return null;
    // Reject quiet tails and periodic background relative to nearby audio.
    let peak = 0;
    const start = Math.max(0, index - LEVEL_NEIGHBORHOOD_FRAMES);
    const end = Math.min(totalFrames - 1, index + LEVEL_NEIGHBORHOOD_FRAMES);
    for (let neighbor = start; neighbor <= end; neighbor += 1) peak = Math.max(peak, energies[neighbor]);
    return energies[index] >= peak * MINIMUM_LOCAL_ENERGY_RATIO ? frame : null;
  });
  const tracked = trackPitch(audibleCandidates);

  let targetFrames = 0;
  const targets = tracked.map((pitch, index) => {
    if (pitch === null) return null;
    if (!hasNearbyPitch(pitch, tracked[index - 1]) && !hasNearbyPitch(pitch, tracked[index + 1])) return null;
    targetFrames += 1;
    return pitch;
  });

  return {
    targets,
    metrics: {
      processingMs: performance.now() - startedAt,
      audioSeconds,
      sampleRate,
      analysisSampleRate,
      targetFrames,
      totalFrames,
      targetCoverage: targetFrames / totalFrames,
    },
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  globalThis.addEventListener('message', ({ data }) => {
    try {
      const prepared = prepareReference(data, (progress) => globalThis.postMessage({ type: 'progress', progress }));
      globalThis.postMessage({ type: 'done', ...prepared });
    } catch (error) {
      globalThis.postMessage({ type: 'error', message: error.message });
    }
  });
}
