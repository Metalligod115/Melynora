import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeLead } from '../src/preparation.js';
import { prepareReference } from '../src/prepare-worker.js';

const SAMPLE_RATE = 12000;
const FREQUENCY = 196;

function leadChannel(gain = 1, offset = 0) {
  return Float32Array.from({ length: SAMPLE_RATE / 2 }, (_, index) =>
    offset + gain * 0.2 * Math.sin(2 * Math.PI * FREQUENCY * index / SAMPLE_RATE));
}

async function analyzeChannels(t, channels) {
  const originalContext = globalThis.OfflineAudioContext;
  const originalWorker = globalThis.Worker;
  t.after(() => {
    globalThis.OfflineAudioContext = originalContext;
    globalThis.Worker = originalWorker;
  });

  globalThis.OfflineAudioContext = class {
    async decodeAudioData() {
      return {
        numberOfChannels: channels.length,
        getChannelData: (channel) => channels[channel],
        length: channels[0].length,
        sampleRate: SAMPLE_RATE,
        duration: channels[0].length / SAMPLE_RATE,
      };
    }
  };
  let submitted;
  globalThis.Worker = class {
    postMessage(audio) {
      submitted = audio.samples;
      queueMicrotask(() => this.onmessage({ data: { type: 'done', ...prepareReference(audio) } }));
    }

    terminate() {}
  };

  const { targets } = await analyzeLead(new Blob(), new AbortController().signal, () => {});
  return { submitted, targets };
}

test('recovers uploaded stereo lead pitch when the channels cancel', async (t) => {
  const lead = leadChannel();
  const { targets } = await analyzeChannels(t, [lead, lead.map((sample) => -sample)]);

  assert.ok(targets.length > 0);
  for (const hz of targets) {
    assert.ok(hz !== null && Math.abs(1200 * Math.log2(hz / FREQUENCY)) < 5, `Expected near ${FREQUENCY} Hz, got ${hz}`);
  }
});

test('uses centered energy to select the strongest channel when a lead nearly cancels', async (t) => {
  const stronger = leadChannel(-1);
  const { submitted } = await analyzeChannels(t, [leadChannel(0.8, 0.4), stronger]);

  assert.ok(submitted.every((sample, index) => sample === stronger[index]), 'Expected the stronger channel after cancellation');
});

test('averages stereo channels when they do not cancel', async (t) => {
  const lead = leadChannel();
  const secondChannel = lead.map((sample) => sample / 2);
  const { submitted } = await analyzeChannels(t, [lead, secondChannel]);

  const expected = lead.map((sample, index) => (sample + secondChannel[index]) / 2);
  assert.ok(submitted.every((sample, index) => sample === expected[index]), 'Expected the averaged stereo channels');
});
