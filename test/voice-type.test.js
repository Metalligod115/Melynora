import { test } from 'node:test';
import { deepStrictEqual } from 'node:assert/strict';
import { estimateVoiceType } from '../src/voice-type.js';

const hz = (note) => 440 * 2 ** ((note - 69) / 12);

test('suggests the closest typical range and preserves ties', () => {
  deepStrictEqual(estimateVoiceType(hz(48), hz(72)), ['Tenor']);
  deepStrictEqual(estimateVoiceType(hz(40), hz(65)), ['Bass', 'Baritone']);
});

test('does not force a classification for narrow, distant, or invalid ranges', () => {
  deepStrictEqual(estimateVoiceType(hz(60), hz(65)), []);
  deepStrictEqual(estimateVoiceType(hz(24), hz(48)), []);
  deepStrictEqual(estimateVoiceType(null, 440), []);
});
