import { test } from 'node:test';
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { hasWordTimings, lineProgress, lyricIndexAt, parseLyrics, wordProgress } from '../src/lyrics.js';

test('parses LRC timestamps and extends each line to the next', () => {
  const lines = parseLyrics('[00:02.50]First line\n[00:05.00]Second line\n[00:09.25]Third', 12);
  deepStrictEqual(lines, [
    { start: 2.5, end: 5, text: 'First line' },
    { start: 5, end: 9.25, text: 'Second line' },
    { start: 9.25, end: 12, text: 'Third' },
  ]);
});

test('parses SRT and VTT timed blocks and strips markup', () => {
  const srt = '1\n00:00:01,500 --> 00:00:03,000\nHello <i>world</i>\n\n2\n00:00:04.000 --> 00:00:06.250\nAgain &amp; again';
  deepStrictEqual(parseLyrics(srt, 10), [
    { start: 1.5, end: 3, text: 'Hello world' },
    { start: 4, end: 6.25, text: 'Again & again' },
  ]);
});

test('spreads plain text lines evenly over the duration', () => {
  const lines = parseLyrics('One\n\nTwo\nThree\nFour', 8);
  deepStrictEqual(lines.map((line) => [line.start, line.end]), [[0, 2], [2, 4], [4, 6], [6, 8]]);
});

test('sanitizes timed arrays from the youtube endpoint', () => {
  const lines = parseLyrics([
    { start: '1', end: 'bad', text: '  Spaced  ' },
    { start: 99, end: 100, text: 'Beyond the song' },
    { start: 2, end: 3, text: '' },
  ], 10);
  deepStrictEqual(lines, [{ start: 1, end: 3, text: 'Spaced' }]);
  deepStrictEqual(parseLyrics(null, 10), []);
  deepStrictEqual(parseLyrics('Word', 0), []); // plain text needs a duration
});

test('lyricIndexAt finds the line being sung', () => {
  const lines = [{ start: 2, end: 4, text: 'a' }, { start: 4, end: 6, text: 'b' }];
  equal(lyricIndexAt(lines, 0), -1);
  equal(lyricIndexAt(lines, 2), 0);
  equal(lyricIndexAt(lines, 5.9), 1);
  equal(lyricIndexAt(lines, 30), 1);
});

test('parses enhanced LRC word timestamps and VTT inline word cues', () => {
  const enhanced = '[00:01.00]<00:01.00>Hello <00:01.50>mel<00:01.70>ody <00:02.20>world<00:02.80>';
  const lrcLines = parseLyrics(enhanced, 10);
  equal(hasWordTimings(lrcLines), true);
  equal(lrcLines[0].text, 'Hello melody world');
  deepStrictEqual(lrcLines[0].words, [
    { start: 1, end: 1.5, text: 'Hello' },
    { start: 1.5, end: 2.2, text: 'melody' },
    { start: 2.2, end: 2.8, text: 'world' },
  ]);

  const vtt = [
    'WEBVTT',
    '',
    '00:00:01.000 --> 00:00:03.000 align:start position:0%',
    'Sing<00:00:01.400><c> along</c><00:00:02.000><c> now</c>',
    '',
    '00:00:03.000 --> 00:00:05.000 align:start position:0%',
    'Sing along now',
    'Hold<00:00:03.500><c> it</c>',
  ].join('\n');
  const vttLines = parseLyrics(vtt, 10);
  equal(vttLines.length, 2);
  equal(vttLines[0].text, 'Sing along now');
  equal(vttLines[0].words[1].start, 1.4);
  equal(vttLines[0].words[1].end, 2);
  equal(vttLines[1].text, 'Hold it');
  equal(vttLines[1].words[0].start, 3);
  equal(vttLines[1].words[1].start, 3.5);
});

test('preserves sanitized word arrays and computes word/line progress', () => {
  const lines = parseLyrics([
    {
      start: 1,
      end: 3,
      text: 'One two',
      words: [
        { start: 1, end: 1.8, text: 'One' },
        { start: 2.2, end: 3, text: 'two' },
        { start: 9, end: 10, text: 'late' },
      ],
    },
  ], 5);
  equal(lines[0].words.length, 2);
  equal(hasWordTimings(lines), true);
  equal(wordProgress(lines[0].words[0], 0.5), 0);
  ok(Math.abs(wordProgress(lines[0].words[0], 1.4) - 0.5) < 1e-9);
  equal(wordProgress(lines[0].words[0], 2.0), 1);
  equal(lineProgress(lines[0], 2), 0.5);
  equal(hasWordTimings([{ start: 0, end: 2, text: 'plain' }]), false);
});
