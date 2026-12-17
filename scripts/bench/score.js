// Score every separated vocal stem in bench-data/out (named <input>--<model>--<device>.wav):
// vocal SDR against the true stem, and the app's reference targets against the truth
// (synthetic songs) or against targets extracted from the true vocal stem (MUSDB).
// Also scores the unseparated mixes and true stems as baselines.
//
// Usage: node scripts/bench/score.js > bench-data/out/quality.json
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { compare, extract } from './evaluate-pitch.js';

const run = promisify(execFile);
const OUT = 'bench-data/out';
const INPUTS = {
  musdb: { dir: 'bench-data/musdb/test' },
  'low-voice': { dir: 'bench-data/synthetic/low-voice', synthetic: true },
  'high-voice': { dir: 'bench-data/synthetic/high-voice', synthetic: true },
};

async function mono(file) {
  const { stdout } = await run(ffmpegPath, ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', '44100', '-'],
    { encoding: 'buffer', maxBuffer: 2 ** 31 });
  return new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4);
}

// Signal-to-distortion ratio (the MDX-challenge "SDR": no projection), per segment.
function sdr(reference, estimate, start = 0, end = reference.length) {
  let signal = 0; let noise = 0;
  for (let i = start; i < Math.min(end, estimate.length); i += 1) {
    signal += reference[i] ** 2;
    noise += (reference[i] - estimate[i]) ** 2;
  }
  return 10 * Math.log10((signal + 1e-8) / (noise + 1e-8));
}

const median = (values) => { const s = [...values].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

const cache = new Map();
async function input(name) {
  if (cache.has(name)) return cache.get(name);
  const { dir, synthetic } = INPUTS[name];
  const vocals = await mono(`${dir}/vocals.wav`);
  let reference; let harmony = new Set(); let segments = [[0, vocals.length]];
  if (synthetic) {
    const truth = JSON.parse(await readFile(`${dir}/truth.json`, 'utf8'));
    reference = truth.lead;
    harmony = new Set(truth.harmonyFrames);
  } else {
    reference = (await extract(`${dir}/vocals.wav`)).targets;
    const clips = JSON.parse(await readFile(`${dir}/clips.json`, 'utf8'));
    segments = clips.map((c) => [Math.round(c.start * 44100), Math.round(c.end * 44100)])
      // Clips with (almost) no vocals make SDR meaningless; MUSDB evaluation skips them too.
      .filter(([a, b]) => { let e = 0; for (let i = a; i < b; i += 1) e += vocals[i] ** 2; return e / (b - a) > 1e-5; });
  }
  const value = { vocals, reference, harmony, segments };
  cache.set(name, value);
  return value;
}

async function score(name, file) {
  const truth = await input(name);
  const estimate = await mono(file);
  const pitch = await extract(file);
  const all = new Set(truth.reference.keys());
  for (const i of truth.harmony) all.delete(i);
  return {
    sdrMedian: median(truth.segments.map(([a, b]) => sdr(truth.vocals, estimate, a, b))),
    pitch: compare(pitch.targets, truth.reference, { exclude: truth.harmony }),
    harmonyPitch: truth.harmony.size ? compare(pitch.targets, truth.reference, { exclude: all }) : undefined,
    extractMs: pitch.metrics.processingMs,
  };
}

const results = [];
for (const name of Object.keys(INPUTS)) {
  for (const kind of ['mix', 'vocals']) {
    results.push({ input: name, model: kind === 'mix' ? 'none (mix)' : 'true vocal stem', device: null,
      ...(await score(name, `${INPUTS[name].dir}/${kind}.wav`)) });
  }
}
for (const file of (await readdir(OUT)).filter((f) => f.endsWith('.wav')).sort()) {
  const [name, model, device] = file.slice(0, -4).split('--');
  if (!INPUTS[name]) continue;
  results.push({ input: name, model, device, ...(await score(name, `${OUT}/${file}`)) });
  process.stderr.write(`scored ${file}\n`);
}
console.log(JSON.stringify(results, null, 1));
