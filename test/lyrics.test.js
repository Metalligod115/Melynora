import { test } from 'node:test';
import { deepStrictEqual, equal } from 'node:assert/strict';
import { lyricIndexAt, parseLyrics } from '../src/lyrics.js';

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
