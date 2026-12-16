import { test } from 'node:test';
import { deepStrictEqual, equal } from 'node:assert/strict';
import { parseLrcText, parseVttText, youtubeVideoId, ytDlpErrorDetail } from '../youtube-import.js';

test('parses watch, short, shorts, music and bare-id youtube references', () => {
  equal(youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s'), 'dQw4w9WgXcQ');
  equal(youtubeVideoId('https://youtu.be/dQw4w9WgXcQ?si=xyz'), 'dQw4w9WgXcQ');
  equal(youtubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  equal(youtubeVideoId('music.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  equal(youtubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  equal(youtubeVideoId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  equal(youtubeVideoId('https://www.youtube.com/watch?v=short'), null);
  equal(youtubeVideoId(''), null);
  equal(youtubeVideoId(null), null);
});

test('parses manual VTT cues into timed lines', () => {
  const vtt = 'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello <b>world</b>\n\n00:00:04.000 --> 00:00:06.250\nSecond line';
  deepStrictEqual(parseVttText(vtt), [
    { start: 1.5, end: 3, text: 'Hello world' },
    { start: 4, end: 6.25, text: 'Second line' },
  ]);
});

test('collapses rolling auto-caption windows into single lines', () => {
  const vtt = [
    'WEBVTT',
    '',
    '00:00:01.000 --> 00:00:02.000',
    'Never gonna',
    '',
    '00:00:01.000 --> 00:00:03.000',
    'Never gonna give',
    '',
    '00:00:01.000 --> 00:00:04.000',
    'Never gonna give you up',
    '',
    '00:00:04.500 --> 00:00:06.000',
    'Never gonna let you down',
  ].join('\n');
  const lines = parseVttText(vtt);
  equal(lines[0].text, 'Never gonna');
  equal(lines[1].text, 'give');
  equal(lines.at(-1).text, 'Never gonna let you down');
});

test('parses LRCLIB synced lyrics (LRC) with sequential ends', () => {
  const lrc = '[ti:Song]\n[00:02.50]First\n[00:05.00]Second\n[00:09.25]Third';
  deepStrictEqual(parseLrcText(lrc), [
    { start: 2.5, end: 5, text: 'First' },
    { start: 5, end: 9.25, text: 'Second' },
    { start: 9.25, end: 13.25, text: 'Third' },
  ]);
});

test('error detail keeps the last yt-dlp ERROR line without urls', () => {
  const error = new Error('[youtube] abc: WARNING something\nERROR: [youtube] abc: Sign in to confirm your age. https://www.youtube.com/watch?v=abc\nERROR: [youtube] abc: This video is unavailable');
  equal(ytDlpErrorDetail(error), '[youtube] abc: This video is unavailable');
  equal(ytDlpErrorDetail(new Error('nope https://x.y/z')), 'yt-dlp reported an error.');
});
