import { test } from 'node:test';
import { equal } from 'node:assert/strict';
import { youtubeVideoId, ytDlpErrorDetail } from '../youtube-import.js';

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

test('error detail keeps the last yt-dlp ERROR line without urls', () => {
  const error = new Error('[youtube] abc: WARNING something\nERROR: [youtube] abc: Sign in to confirm your age. https://www.youtube.com/watch?v=abc\nERROR: [youtube] abc: This video is unavailable');
  equal(ytDlpErrorDetail(error), '[youtube] abc: This video is unavailable');
  equal(ytDlpErrorDetail(new Error('nope https://x.y/z')), 'yt-dlp reported an error.');
});
