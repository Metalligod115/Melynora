import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMicFrame } from '../src/microphone.js';
import { analyzePitch } from '../src/pitch.js';

test('a detectable but quiet voice reduces coverage rather than counting as a missed phrase', () => {
  const rate = 12000;
  const quiet = Float32Array.from({ length: 768 }, (_, i) => 0.0037 * Math.sin(2 * Math.PI * 220 * i / rate));
  const enoughLevel = quiet.map((sample) => sample * 4);
  const roomSilence = new Float32Array(quiet.length);
  assert.equal(classifyMicFrame(analyzePitch(quiet, rate)), 'uncertain');
  assert.equal(classifyMicFrame(analyzePitch(enoughLevel, rate)), 'voiced');
  assert.equal(classifyMicFrame(analyzePitch(roomSilence, rate)), 'silent');
  assert.equal(classifyMicFrame({ ...analyzePitch(roomSilence, rate), muted: true }), 'uncertain');
});
