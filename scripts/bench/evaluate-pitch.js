// Run the app's reference-pitch extractor on an audio file and compare its targets
// with a reference: a synthetic truth.json, or the targets extracted from another
// (clean) audio file such as a true vocal stem.
//
// Usage:
//   node scripts/bench/evaluate-pitch.js <audio> [--truth truth.json | --reference clean.wav] [--json]
//
// Audio is decoded and resampled to 12 kHz with the bundled FFmpeg, like the browser's
// OfflineAudioContext(…, 12000) does, then mixed with the app's channel mixer.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { mixLeadChannels } from '../../src/preparation.js';
import { prepareReference } from '../../src/prepare-worker.js';

const run = promisify(execFile);
const RATE = 12000;

async function probeChannels(file) {
  const { stderr } = await run(ffmpegPath, ['-hide_banner', '-i', file], { maxBuffer: 1 << 20 }).catch((e) => e);
  const match = /Audio:.*?, (mono|stereo|(\d+) channels)/.exec(stderr);
  if (!match) throw new Error(`Could not read audio stream of ${file}`);
  return match[1] === 'mono' ? 1 : match[1] === 'stereo' ? 2 : Number(match[2]);
}

export async function decode(file) {
  const channels = await probeChannels(file);
  const started = performance.now();
  const { stdout } = await run(ffmpegPath, ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', String(channels),
    '-ar', String(RATE), '-'], { encoding: 'buffer', maxBuffer: 1 << 30 });
  const interleaved = new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4);
  const length = interleaved.length / channels;
  const data = Array.from({ length: channels }, (_, c) => {
    const channel = new Float32Array(length);
    for (let i = 0; i < length; i += 1) channel[i] = interleaved[i * channels + c];
    return channel;
  });
  const audio = { numberOfChannels: channels, length, getChannelData: (c) => data[c] };
  const samples = mixLeadChannels(audio);
  return { samples, sampleRate: RATE, duration: length / RATE, decodeMs: performance.now() - started };
}

export async function extract(file) {
  const audio = await decode(file);
  const { targets, metrics } = prepareReference(audio);
  return { targets, metrics: { ...metrics, decodeMs: audio.decodeMs } };
}

const cents = (a, b) => 1200 * Math.log2(a / b);

// Frame-level melody metrics in the spirit of MIREX melody extraction.
export function compare(estimate, reference, { exclude = new Set() } = {}) {
  let refVoiced = 0; let estVoiced = 0; let hits = 0; let falseTargets = 0;
  let within50 = 0; let chroma50 = 0; let octaveErrors = 0;
  const errors = [];
  const length = Math.min(estimate.length, reference.length);
  for (let i = 0; i < length; i += 1) {
    if (exclude.has(i)) continue;
    const ref = reference[i];
    const est = estimate[i];
    if (ref) refVoiced += 1;
    if (est) estVoiced += 1;
    if (est && !ref) falseTargets += 1;
    if (!(est && ref)) continue;
    hits += 1;
    const error = cents(est, ref);
    const folded = error - 1200 * Math.round(error / 1200);
    if (Math.abs(error) <= 50) { within50 += 1; errors.push(Math.abs(error)); }
    if (Math.abs(folded) <= 50) chroma50 += 1;
    if (Math.abs(folded) <= 50 && Math.abs(error) > 600) octaveErrors += 1;
  }
  errors.sort((a, b) => a - b);
  const ratio = (a, b) => (b ? a / b : null);
  return {
    referenceFrames: refVoiced,
    estimateFrames: estVoiced,
    voicedRecall: ratio(hits, refVoiced),
    falseTargetRate: ratio(falseTargets, estVoiced),
    // Share of reference-voiced frames whose target is within 50 cents.
    rawPitchAccuracy: ratio(within50, refVoiced),
    // Same, accepting octave equivalents, as scoring does.
    chromaAccuracy: ratio(chroma50, refVoiced),
    octaveErrorRate: ratio(octaveErrors, hits),
    medianAbsCents: errors.length ? errors[Math.floor(errors.length / 2)] : null,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const file = args[0];
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const estimate = await extract(file);
  const result = { file, metrics: estimate.metrics };
  if (flag('--truth')) {
    const truth = JSON.parse(await readFile(flag('--truth'), 'utf8'));
    const harmony = new Set(truth.harmonyFrames);
    result.vsTruth = compare(estimate.targets, truth.lead, { exclude: harmony });
    if (harmony.size) {
      const all = new Set(truth.lead.keys());
      for (const i of harmony) all.delete(i);
      result.vsTruthHarmony = compare(estimate.targets, truth.lead, { exclude: all });
    }
  }
  if (flag('--reference')) {
    const reference = await extract(flag('--reference'));
    result.vsReference = compare(estimate.targets, reference.targets);
  }
  if (args.includes('--json')) console.log(JSON.stringify(result));
  else console.dir(result, { depth: null });
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replaceAll('\\', '/')}`) await main();
