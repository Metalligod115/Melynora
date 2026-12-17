import assert from 'node:assert/strict';
import test from 'node:test';
import { breakdown, describeSection, points, tips, verdict, weakestSections, withheldReason } from '../src/feedback.js';
import { summarize } from '../src/scoring.js';

const voiced = (hz) => ({ status: 'voiced', hz });
const silent = { status: 'silent', hz: null };
const uncertain = { status: 'uncertain', hz: null };
const cents = (hz, offset) => hz * 2 ** (offset / 1200);

test('breaks a score down into on-pitch, close, off and silent shares that add up to 100', () => {
  const targets = Array(30).fill(220);
  const result = summarize(targets, [
    ...Array(10).fill(voiced(220)),
    ...Array(10).fill(voiced(cents(220, 60))),
    ...Array(5).fill(voiced(cents(220, -200))),
    ...Array(5).fill(silent),
  ]);
  const parts = Object.fromEntries(breakdown(result).map(({ key, percent, count }) => [key, { percent, count }]));
  assert.deepEqual(parts.matched, { percent: 33, count: 10 });
  assert.deepEqual(parts.close, { percent: 33, count: 10 });
  assert.deepEqual(parts.off, { percent: 17, count: 5 });
  assert.deepEqual(parts.missed, { percent: 17, count: 5 });
  assert.equal(breakdown(result).reduce((sum, { percent }) => sum + percent, 0), 100);

  const split = points(result);
  assert.equal(split.onPitch + split.partial, result.score);
  assert.equal(split.onPitch, 33);
  assert.equal(split.lost, 100 - result.score);
});

test('gives a verdict by score band and none without a score', () => {
  assert.equal(verdict(95).title, 'Excellent');
  assert.equal(verdict(60).title, 'Good');
  assert.equal(verdict(10).title, 'Keep practicing');
  assert.equal(verdict(null), null);
});

test('explains a withheld score in terms of how much singing was heard', () => {
  const targets = Array(40).fill(220);
  const result = summarize(targets, [...Array(10).fill(voiced(220)), ...Array(30).fill(uncertain)]);
  assert.equal(result.score, null);
  assert.match(withheldReason(result), /25% of the melody.*at least 65%/);
  assert.equal(withheldReason(summarize(targets, Array(40).fill(voiced(220)))), null);
});

test('points out a consistent direction of misses and long silences', () => {
  const targets = Array(40).fill(220);
  const flat = summarize(targets, [...Array(20).fill(voiced(220)), ...Array(20).fill(voiced(cents(220, -150)))]);
  assert.ok(tips(flat).some((tip) => /too low/.test(tip)));
  assert.ok(!tips(flat).some((tip) => /too high/.test(tip)));

  const quiet = summarize(targets, [...Array(28).fill(voiced(220)), ...Array(12).fill(silent)]);
  assert.ok(tips(quiet).some((tip) => /silent for 30%/.test(tip)));

  const perfect = summarize(targets, Array(40).fill(voiced(220)));
  assert.deepEqual(tips(perfect).length, 1);
  assert.match(tips(perfect)[0], /Excellent/);
});

test('labels sections and picks the weakest ones in song order', () => {
  const targets = Array(240).fill(220);
  const samples = [
    ...Array(80).fill(voiced(220)),
    ...Array(80).fill(voiced(cents(220, -150))),
    ...Array(80).fill(silent),
  ];
  const { sections } = summarize(targets, samples);
  assert.deepEqual(sections.map((section) => describeSection(section).label), ['On pitch', 'Often too low', 'Mostly silent']);
  assert.deepEqual(weakestSections(sections).map(({ start }) => start), [4, 8]);
  assert.equal(describeSection({ ...sections[0], score: null, targetFrames: 3 }).label, 'Too little melody to judge');
});
