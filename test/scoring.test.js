import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePitch, FRAME_SECONDS, pitchName, SCORING, summarize } from '../src/scoring.js';

const voiced = (hz) => ({ status: 'voiced', hz });
const silent = { status: 'silent', hz: null };
const uncertain = { status: 'uncertain', hz: null };

test('compares pitch by the nearest octave and displays the original note', () => {
  assert.equal(comparePitch(440, 220), 0);
  assert.equal(comparePitch(110, 220), 0);
  assert.ok(comparePitch(452, 220) > 0);
  assert.ok(comparePitch(428, 220) < 0);
  assert.equal(comparePitch(null, 220), null);
  assert.equal(pitchName(440), 'A4');
  assert.equal(pitchName(246.94), 'B3');
  assert.equal(pitchName(null), '—');
});

test('distinguishes close matches, silence and uncertainty and excludes reference gaps', () => {
  const targetHz = 220;
  const partialCents = (SCORING.fullCreditCents + SCORING.partialCreditCents) / 2;
  const sharp = voiced(2 * targetHz * 2 ** (partialCents / 1200));
  const flat = voiced(targetHz * 2 ** (-partialCents / 1200));
  const targets = [...Array(25).fill(targetHz), ...Array(3).fill(null)];
  const captures = [
    ...Array(10).fill(voiced(targetHz / 2)),
    ...Array(3).fill(sharp),
    ...Array(3).fill(flat),
    ...Array(4).fill(silent),
    ...Array(5).fill(uncertain),
    ...Array(3).fill(silent),
  ];
  const result = summarize(targets, captures);
  assert.equal(result.targetFrames, 25);
  assert.equal(result.assessableFrames, 20);
  assert.equal(result.coverage, 0.8);
  assert.equal(result.score, 65);
  assert.equal(result.matched, 10);
  assert.equal(result.sharp, 3);
  assert.equal(result.flat, 3);
  assert.equal(result.close, 6);
  assert.ok(Math.abs(result.partialCredit - 3) < 1e-9);
  assert.equal(result.missed, 4);
  assert.equal(result.uncertain, 5);
});

test('missed phrases lower the score while absent or malformed microphone data lowers coverage', () => {
  const targets = Array(40).fill(220);
  const misses = summarize(targets, Array(40).fill(silent));
  assert.equal(misses.score, 0);
  assert.equal(misses.missed, 40);
  assert.equal(misses.coverage, 1);

  const captures = [...Array(20).fill(voiced(220)), voiced(NaN), uncertain];
  const insufficient = summarize(targets, captures);
  assert.equal(insufficient.score, null);
  assert.equal(insufficient.missed, 0);
  assert.equal(insufficient.coverage, 0.5);
  assert.equal(insufficient.uncertain, 20);
});

test('a late octave-equivalent melody loses credit at note changes', () => {
  const notes = [220, 261.63, 329.63, 246.94, 293.66, 349.23, 261.63, 392];
  const framesPerNote = 10;
  const targets = notes.flatMap((hz) => Array(framesPerNote).fill(hz));
  const aligned = targets.map((hz) => voiced(hz * 2));
  const late = [silent, silent, ...aligned.slice(0, -2)];

  assert.equal(summarize(targets, aligned).score, 100);
  const result = summarize(targets, late);
  assert.equal(result.coverage, 1);
  assert.equal(result.matched, 64);
  assert.equal(result.missed, 2);
  assert.equal(result.score, 80);
});

test('uses a half-open range on frame centers for repetitions and section feedback', () => {
  const targets = Array(100).fill(220);
  const captures = [...Array(20).fill(silent), ...Array(80).fill(voiced(220))];
  const result = summarize(targets, captures, { start: 20 * FRAME_SECONDS, end: 40 * FRAME_SECONDS });
  assert.equal(result.targetFrames, 20);
  assert.equal(result.score, 100);
  assert.equal(result.missed, 0);

  const full = summarize(targets, captures);
  assert.deepEqual(full.sections.map(({ start, end, targetFrames }) => ({ start, end, targetFrames })), [
    { start: 0, end: 4, targetFrames: 80 }, { start: 4, end: 5, targetFrames: 20 },
  ]);
  assert.equal(full.sections[0].missed, 20);
  assert.equal(full.sections[1].score, 100);
  assert.equal(summarize([220, 220], [voiced(220), voiced(220)]).score, null);
});
