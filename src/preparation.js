export const MAX_AUDIO_BYTES = 100_000_000;
export const MAX_DURATION = 15 * 60;

export function mixLeadChannels(audio) {
  const { length, numberOfChannels } = audio;
  if (numberOfChannels === 1) return audio.getChannelData(0).slice();

  const samples = new Float32Array(length);
  let strongestChannel;
  let strongestEnergy = 0;
  let totalEnergy = 0;
  for (let channel = 0; channel < numberOfChannels; channel += 1) {
    const input = audio.getChannelData(channel);
    let sum = 0;
    let squares = 0;
    for (let index = 0; index < length; index += 1) {
      const sample = input[index];
      samples[index] += sample / numberOfChannels;
      sum += sample;
      squares += sample * sample;
    }
    const energy = Math.max(0, squares - sum * sum / length);
    totalEnergy += energy;
    if (energy > strongestEnergy) {
      strongestChannel = input;
      strongestEnergy = energy;
    }
  }

  let mixSum = 0;
  let mixSquares = 0;
  for (const sample of samples) {
    mixSum += sample;
    mixSquares += sample * sample;
  }
  const mixEnergy = mixSquares - mixSum * mixSum / length;
  // If averaging removes over 75% of the energy expected from independent
  // channels, phase cancellation can erase the lead before pitch analysis.
  const expectedEnergy = totalEnergy / numberOfChannels ** 2;
  if (strongestChannel && mixEnergy < 0.25 * expectedEnergy) samples.set(strongestChannel);

  return samples;
}

async function decodeLead(file, signal) {
  const bytes = await file.arrayBuffer();
  signal.throwIfAborted();
  const context = new OfflineAudioContext(1, 1, 12000);
  const audio = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  const samples = mixLeadChannels(audio);
  return { samples, sampleRate: audio.sampleRate, duration: audio.duration };
}

export async function identifySong(file, signal) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  signal.throwIfAborted();
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function analyzeLead(file, signal, onProgress) {
  const decodeStart = performance.now();
  const audio = await decodeLead(file, signal);
  const decodeMs = performance.now() - decodeStart;
  if (audio.duration > MAX_DURATION) throw new Error('Choose audio up to 15 minutes long.');

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./prepare-worker.js', import.meta.url), { type: 'module' });
    function finish(callback, value) {
      signal.removeEventListener('abort', abort);
      worker.terminate();
      callback(value);
    }
    function abort() { finish(reject, signal.reason); }
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () => finish(reject, new Error('Reference preparation stopped. Try loading the audio again.'));
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.progress);
      if (data.type === 'done') finish(resolve, { targets: data.targets, metrics: { ...data.metrics, decodeMs } });
      if (data.type === 'error') finish(reject, new Error(data.message));
    };
    try {
      worker.postMessage(audio, [audio.samples.buffer]);
    } catch (error) {
      finish(reject, error);
    }
  });
}

export function compareKnownReference(targets, notes, frameSeconds) {
  let expected = 0;
  let detected = 0;
  let maximumAbsoluteCents = 0;
  let totalAbsoluteCents = 0;
  let unexpected = 0;
  for (const [index, pitch] of targets.entries()) {
    const time = (index + 0.5) * frameSeconds;
    const stable = notes.find((note) => time >= note.start + 0.08 && time <= note.end - 0.08);
    if (stable) {
      expected += 1;
      if (!pitch) continue;
      detected += 1;
      const error = Math.abs(1200 * Math.log2(pitch / stable.hz));
      maximumAbsoluteCents = Math.max(maximumAbsoluteCents, error);
      totalAbsoluteCents += error;
    } else if (pitch && !notes.some((note) => time >= note.start - 0.08 && time <= note.end + 0.08)) {
      unexpected += 1;
    }
  }
  return { expected, detected, unexpected, maximumAbsoluteCents, meanAbsoluteCents: detected ? totalAbsoluteCents / detected : null };
}
