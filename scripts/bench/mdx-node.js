// JavaScript-only vocal separation with an MDX-Net ONNX model (e.g. Kim_Vocal_2.onnx),
// ported from audio-separator's MDX pipeline so the two can be compared.
//
// Needs onnxruntime-node, which is not a project dependency:
//   npm install --no-save onnxruntime-node
// Usage:
//   node scripts/bench/mdx-node.js <model.onnx> <cpu|dml|webgpu> <mix> <vocals-out.wav>
// Prints one JSON line with timings and memory.
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import ort from 'onnxruntime-node';

const run = promisify(execFile);
const RATE = 44100;
const N_FFT = Number(process.env.MDX_N_FFT ?? 7680);
const HOP = 1024;
const DIM_F = Number(process.env.MDX_DIM_F ?? 3072);
const DIM_T = 256;
const OVERLAP = Number(process.env.MDX_OVERLAP ?? 0.25);
const BINS = N_FFT / 2 + 1;
const TRIM = N_FFT / 2;
const CHUNK = HOP * (DIM_T - 1);
const GEN = CHUNK - 2 * TRIM;

// --- FFT: radix-2 in place, and Bluestein for the non-power-of-two N_FFT -------------
function fft2(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = (inverse ? 2 : -2) * Math.PI / size;
    const wr = Math.cos(angle); const wi = Math.sin(angle);
    for (let start = 0; start < n; start += size) {
      let cr = 1; let ci = 0;
      for (let k = 0; k < size / 2; k += 1) {
        const a = start + k; const b = a + size / 2;
        const tr = re[b] * cr - im[b] * ci; const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const next = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = next;
      }
    }
  }
}

function bluestein(n) {
  let m = 1;
  while (m < 2 * n - 1) m <<= 1;
  const cr = new Float64Array(n); const ci = new Float64Array(n);
  for (let k = 0; k < n; k += 1) {
    const angle = Math.PI * ((k * k) % (2 * n)) / n;
    cr[k] = Math.cos(angle); ci[k] = Math.sin(angle);
  }
  const br = new Float64Array(m); const bi = new Float64Array(m);
  br[0] = cr[0]; bi[0] = ci[0];
  for (let k = 1; k < n; k += 1) { br[k] = br[m - k] = cr[k]; bi[k] = bi[m - k] = ci[k]; }
  fft2(br, bi);
  const ar = new Float64Array(m); const ai = new Float64Array(m);
  // Forward DFT (sign -1) of a complex input of length n, written to outRe/outIm.
  return function dft(inRe, inIm, outRe, outIm, inverse = false) {
    ar.fill(0); ai.fill(0);
    const s = inverse ? -1 : 1;
    for (let k = 0; k < n; k += 1) {
      const xr = inRe[k]; const xi = inIm ? inIm[k] : 0;
      ar[k] = xr * cr[k] + xi * ci[k] * s; ai[k] = xi * cr[k] - xr * ci[k] * s;
    }
    fft2(ar, ai);
    for (let k = 0; k < m; k += 1) {
      const xr = ar[k]; const yr = br[k]; const yi = bi[k] * s;
      ar[k] = xr * yr - ai[k] * yi; ai[k] = xr * yi + ai[k] * yr;
    }
    fft2(ar, ai, true);
    for (let k = 0; k < n; k += 1) {
      const xr = ar[k] / m; const xi = ai[k] / m;
      outRe[k] = xr * cr[k] + xi * ci[k] * s; outIm[k] = xi * cr[k] - xr * ci[k] * s;
    }
  };
}

const dft = bluestein(N_FFT);
const window = Float64Array.from({ length: N_FFT }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N_FFT));
const frameRe = new Float64Array(N_FFT); const frameIm = new Float64Array(N_FFT);
const specRe = new Float64Array(N_FFT); const specIm = new Float64Array(N_FFT);

// Both channels share one complex DFT per frame (left as real part, right as imaginary
// part), which halves the transform work. Matches torch.stft/istft with center=True.
function reflect(index, length) {
  if (index < 0) return -index;
  return index >= length ? 2 * (length - 1) - index : index;
}

// torch.stft(center=True, reflect padding) of both channels into the model input layout.
function stft(left, right, input) {
  const plane = DIM_F * DIM_T;
  for (let t = 0; t < DIM_T; t += 1) {
    for (let i = 0; i < N_FFT; i += 1) {
      const index = reflect(t * HOP + i - N_FFT / 2, left.length);
      frameRe[i] = left[index] * window[i];
      frameIm[i] = right[index] * window[i];
    }
    dft(frameRe, frameIm, specRe, specIm);
    for (let f = 0; f < DIM_F; f += 1) {
      const keep = f >= 3; // the pipeline zeroes the lowest three bins
      const g = (N_FFT - f) % N_FFT;
      // Split Z into the spectra of the two real signals.
      const leftRe = (specRe[f] + specRe[g]) / 2; const leftIm = (specIm[f] - specIm[g]) / 2;
      const rightRe = (specIm[f] + specIm[g]) / 2; const rightIm = (specRe[g] - specRe[f]) / 2;
      const at = f * DIM_T + t;
      input[at] = keep ? leftRe : 0;
      input[plane + at] = keep ? leftIm : 0;
      input[2 * plane + at] = keep ? rightRe : 0;
      input[3 * plane + at] = keep ? rightIm : 0;
    }
  }
}

// torch.istft(center=True) of the model output for both channels; CHUNK samples each.
function istft(output) {
  const plane = DIM_F * DIM_T;
  const total = N_FFT + HOP * (DIM_T - 1);
  const signals = [new Float64Array(total), new Float64Array(total)];
  const norm = new Float64Array(total);
  for (let t = 0; t < DIM_T; t += 1) {
    specRe.fill(0); specIm.fill(0);
    for (let f = 0; f < DIM_F; f += 1) {
      const at = f * DIM_T + t;
      const lr = output[at]; const li = f ? output[plane + at] : 0;
      const rr = output[2 * plane + at]; const ri = f ? output[3 * plane + at] : 0;
      // Z = L + jR, using Hermitian symmetry of each real signal's spectrum.
      specRe[f] = lr - ri; specIm[f] = li + rr;
      if (f) { specRe[N_FFT - f] = lr + ri; specIm[N_FFT - f] = rr - li; }
    }
    dft(specRe, specIm, frameRe, frameIm, true);
    for (let i = 0; i < N_FFT; i += 1) {
      signals[0][t * HOP + i] += frameRe[i] / N_FFT * window[i];
      signals[1][t * HOP + i] += frameIm[i] / N_FFT * window[i];
      norm[t * HOP + i] += window[i] * window[i];
    }
  }
  return signals.map((signal) => {
    const out = new Float32Array(CHUNK);
    for (let i = 0; i < CHUNK; i += 1) out[i] = signal[i + N_FFT / 2] / Math.max(norm[i + N_FFT / 2], 1e-11);
    return out;
  });
}

async function decodeStereo(file) {
  const { stdout } = await run(ffmpegPath, ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-'],
    { encoding: 'buffer', maxBuffer: 2 ** 31 });
  const interleaved = new Float32Array(stdout.buffer, stdout.byteOffset, stdout.byteLength / 4);
  const length = interleaved.length / 2;
  const channels = [new Float32Array(length), new Float32Array(length)];
  let peak = 0;
  for (let i = 0; i < length; i += 1) {
    channels[0][i] = interleaved[2 * i]; channels[1][i] = interleaved[2 * i + 1];
    peak = Math.max(peak, Math.abs(channels[0][i]), Math.abs(channels[1][i]));
  }
  if (peak > 0.9) for (const c of channels) for (let i = 0; i < length; i += 1) c[i] *= 0.9 / peak;
  return channels;
}

function wav(channels) {
  const length = channels[0].length;
  const buffer = Buffer.alloc(44 + length * 8);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + length * 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(3, 20); buffer.writeUInt16LE(2, 22);
  buffer.writeUInt32LE(RATE, 24); buffer.writeUInt32LE(RATE * 8, 28); buffer.writeUInt16LE(8, 32);
  buffer.writeUInt16LE(32, 34); buffer.write('data', 36); buffer.writeUInt32LE(length * 8, 40);
  for (let i = 0; i < length; i += 1) {
    buffer.writeFloatLE(channels[0][i], 44 + i * 8); buffer.writeFloatLE(channels[1][i], 48 + i * 8);
  }
  return buffer;
}

async function main() {
  const [model, provider, mixFile, out] = process.argv.slice(2);
  const started = performance.now();
  const session = await ort.InferenceSession.create(model, { executionProviders: [provider] });
  const loaded = performance.now();
  const mix = await decodeStereo(mixFile);
  const length = mix[0].length;
  const pad = GEN + TRIM - (length % GEN);
  const total = TRIM + length + pad;
  const mixture = mix.map((c) => { const p = new Float32Array(total); p.set(c, TRIM); return p; });
  const result = [new Float32Array(total), new Float32Array(total)];
  const divider = new Float32Array(total);
  const step = Math.floor((1 - OVERLAP) * CHUNK);
  const input = new Float32Array(4 * DIM_F * DIM_T);
  let dspMs = 0; let inferMs = 0;
  for (let start = 0; start < total; start += step) {
    const end = Math.min(start + CHUNK, total);
    const actual = end - start;
    let t0 = performance.now();
    const parts = mixture.map((channel) => {
      const part = new Float32Array(CHUNK);
      part.set(channel.subarray(start, end));
      return part;
    });
    stft(parts[0], parts[1], input);
    let t1 = performance.now();
    dspMs += t1 - t0;
    const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 4, DIM_F, DIM_T]) };
    const output = (await session.run(feeds))[session.outputNames[0]].data;
    t0 = performance.now();
    inferMs += t0 - t1;
    const waves = istft(output);
    for (let c = 0; c < 2; c += 1) {
      const wave = waves[c];
      for (let i = 0; i < actual; i += 1) {
        const w = OVERLAP ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (actual - 1)) : 1;
        result[c][start + i] += wave[i] * w;
        if (c === 0) divider[start + i] += w;
      }
    }
    t1 = performance.now();
    dspMs += t1 - t0;
  }
  const vocals = result.map((c) => {
    const v = new Float32Array(length);
    for (let i = 0; i < length; i += 1) v[i] = c[i + TRIM] / (divider[i + TRIM] || 1);
    return v;
  });
  const finished = performance.now();
  await writeFile(out, wav(vocals));
  console.log(JSON.stringify({
    model: basename(model), runtime: 'onnxruntime-node', device: provider, overlap: OVERLAP, mix: mixFile,
    audioSeconds: length / RATE, loadSeconds: (loaded - started) / 1000, separateSeconds: (finished - loaded) / 1000,
    dspSeconds: dspMs / 1000, inferenceSeconds: inferMs / 1000,
    peakRamMiB: process.resourceUsage().maxRSS / 1024,
  }));
}

await main();
