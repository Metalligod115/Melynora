import { test } from 'node:test';
import { deepStrictEqual, equal } from 'node:assert/strict';
import { handleYoutubeSearch, parseGeniusHtml, parseLrcText, parseVttText, youtubeVideoId, ytDlpErrorDetail } from '../youtube-import.js';

test('YouTube search returns unique practice videos in order without downloading audio', async () => {
  const video = { id: 'dQw4w9WgXcQ', title: 'Song', channel: 'Artist', duration: 900 };
  const response = {
    writeHead(status) { this.status = status; },
    end(body) { this.body = JSON.parse(body); },
  };
  const calls = [];
  await handleYoutubeSearch([JSON.stringify({ query: '  Artist & Song ' })], response, async options => {
    calls.push(options);
    return JSON.stringify({ entries: [
      null, { ...video, id: 'bad' }, { ...video, duration: 901 },
      { ...video, live_status: 'is_live' }, { ...video, live_status: 'is_upcoming' },
      video, video, { id: 'aqz-KE-bpKQ', title: 'Cover', uploader: 'Band' },
    ] });
  });
  equal(calls.length, 2);
  for (const args of calls) {
    equal(args.includes('--flat-playlist'), true);
    equal(args.includes('--dump-single-json'), true);
  }
  deepStrictEqual(calls.map(args => args.slice(-1)[0]).sort(), ['ytsearch15:Artist & Song', 'ytsearch15:Artist & Song isolated vocals']);
  equal(response.status, 200);
  deepStrictEqual(response.body.results, [video, { id: 'aqz-KE-bpKQ', title: 'Cover', channel: 'Band', duration: null }]);
});

test('YouTube search ranks isolated vocals matches first', async () => {
  const response = {
    writeHead(status) { this.status = status; },
    end(body) { this.body = JSON.parse(body); },
  };
  await handleYoutubeSearch([JSON.stringify({ query: 'Song' })], response, async args => {
    const vocals = args.at(-1).includes('isolated vocals');
    return JSON.stringify({ entries: vocals
      ? [{ id: 'vocalsAAAAA', title: 'Song - Isolated Vocals', channel: 'A', duration: 200 }]
      : [{ id: 'plainBBBBBB', title: 'Song official', channel: 'B', duration: 200 },
        { id: 'vocalsAAAAA', title: 'Song - Isolated Vocals', channel: 'A', duration: 200 }] });
  });
  equal(response.status, 200);
  deepStrictEqual(response.body.results.map(video => video.id), ['vocalsAAAAA', 'plainBBBBBB']);
});

test('YouTube search still works when the isolated vocals search fails', async () => {
  const response = {
    writeHead(status) { this.status = status; },
    end(body) { this.body = JSON.parse(body); },
  };
  await handleYoutubeSearch([JSON.stringify({ query: 'Song' })], response, async args => {
    if (args.at(-1).includes('isolated vocals')) throw new Error('boom');
    return JSON.stringify({ entries: [{ id: 'plainBBBBBB', title: 'Song official', channel: 'B', duration: 200 }] });
  });
  equal(response.status, 200);
  deepStrictEqual(response.body.results.map(video => video.id), ['plainBBBBBB']);
});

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

test('parses YouTube auto-caption VTT with cue settings and inline word timings', () => {
  const vtt = [
    'WEBVTT',
    'Kind: captions',
    'Language: en',
    '',
    '00:00:00.500 --> 00:00:01.000 align:start position:0%',
    '[Music]',
    '',
    '00:00:18.640 --> 00:00:20.550 align:start position:0%',
    "We're<00:00:18.880><c> no</c><00:00:19.120><c> strangers</c><00:00:19.680><c> to</c><00:00:19.920><c> love</c>",
    '',
    '00:00:20.550 --> 00:00:20.560 align:start position:0%',
    "We're no strangers to love",
    '',
    '00:00:20.560 --> 00:00:22.400 align:start position:0%',
    "We're no strangers to love",
    'You<00:00:20.800><c> know</c><00:00:21.040><c> the</c><00:00:21.280><c> rules</c>',
  ].join('\n');
  const lines = parseVttText(vtt);
  equal(lines.length, 2);
  equal(lines[0].text, "We're no strangers to love");
  equal(lines[0].start, 18.64);
  equal(lines[0].end, 20.55);
  equal(lines[0].words.length, 5);
  deepStrictEqual(lines[0].words[0], { start: 18.64, end: 18.88, text: "We're" });
  deepStrictEqual(lines[0].words[4], { start: 19.92, end: 20.55, text: 'love' });
  equal(lines[1].text, 'You know the rules');
  equal(lines[1].words.length, 4);
  deepStrictEqual(lines[1].words[0], { start: 20.56, end: 20.8, text: 'You' });
});

test('parses enhanced LRC with inline word timestamps', () => {
  const lrc = '[00:02.00]<00:02.00>First <00:02.40>word <00:03.10>here<00:03.60>\n[00:05.00]Plain line';
  const lines = parseLrcText(lrc);
  equal(lines.length, 2);
  deepStrictEqual(lines[0].words, [
    { start: 2, end: 2.4, text: 'First' },
    { start: 2.4, end: 3.1, text: 'word' },
    { start: 3.1, end: 3.6, text: 'here' },
  ]);
  equal(lines[0].end, 3.6);
  equal(lines[1].words, undefined);
});

test('parses Genius lyrics containers and strips section headers', () => {
  const html = `
    <div data-lyrics-container="true">
      [Verse 1]<br/>
      Hello <i>world</i><br>
      Line &amp; <span>two</span>&#x27;s here
    </div>
    <div data-lyrics-container="true">[Chorus]<br>Sing it</div>
  `;
  deepStrictEqual(parseGeniusHtml(html), [
    { text: 'Hello world' },
    { text: "Line & two's here" },
    { text: 'Sing it' },
  ]);
  equal(parseGeniusHtml('<div>No lyrics here</div>'), null);
});
