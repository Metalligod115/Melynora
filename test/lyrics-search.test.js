import { test } from 'node:test';
import { deepStrictEqual, equal, match } from 'node:assert/strict';
import { hasTimestamps, lyricsSearchQuery } from '../src/lyrics.js';
import { handleLyricsFetch, handleLyricsSearch } from '../youtube-import.js';

function capture() {
  const response = {
    writeHead(status) { this.status = status; },
    end(body) { this.body = JSON.parse(body); },
  };
  return response;
}

const jsonResponse = (body, ok = true) => ({ ok, json: async () => body, text: async () => JSON.stringify(body) });

test('search text comes from the file name without promo tags or stem labels', () => {
  equal(lyricsSearchQuery('Artist - Song (Official Video).mp3'), 'Artist - Song');
  equal(lyricsSearchQuery('Artist - Song [Isolated Vocals].wav'), 'Artist - Song');
  equal(lyricsSearchQuery('Artist - Song - Isolated Vocals.flac'), 'Artist - Song');
  equal(lyricsSearchQuery('Artist_-_Song_(Live).m4a'), 'Artist - Song (Live)');
  equal(lyricsSearchQuery('Song (feat. Guest) (Remix).mp3'), 'Song (feat. Guest) (Remix)');
  equal(lyricsSearchQuery('Mr.Brightside'), 'Mr.Brightside');
  equal(lyricsSearchQuery(''), '');
});

test('lyrics search lists LRCLIB matches with timed lines first, then Genius pages', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    if (url.startsWith('https://lrclib.net/api/search')) {
      return jsonResponse([
        { id: 1, trackName: 'Song', artistName: 'Artist', duration: 201.4, plainLyrics: 'plain only' },
        { id: 2, trackName: 'Song', artistName: 'Artist', duration: 200, syncedLyrics: '[00:01.00] hi' },
        { id: 3, trackName: 'Nothing', artistName: 'Artist' },
      ]);
    }
    if (url.startsWith('https://genius.com/api/search/multi')) {
      return jsonResponse({ response: { sections: [{ type: 'song', hits: [
        { result: { url: 'https://genius.com/Artist-song-lyrics', title: 'Song', primary_artist: { name: 'Artist' } } },
        { result: { url: 'https://evil.example/song', title: 'Song' } },
      ] }] } });
    }
    throw new Error(`unexpected ${url}`);
  };
  delete process.env.GENIUS_ACCESS_TOKEN;
  const response = capture();
  await handleLyricsSearch([JSON.stringify({ query: ' Artist - Song ' })], response, fetchFn);
  equal(response.status, 200);
  match(calls[0], /lrclib\.net\/api\/search\?q=Artist\+-\+Song/);
  deepStrictEqual(response.body.results, [
    { source: 'lrclib', ref: '2', title: 'Song', artist: 'Artist', synced: true, duration: 200 },
    { source: 'lrclib', ref: '1', title: 'Song', artist: 'Artist', synced: false, duration: 201 },
    { source: 'genius', ref: 'https://genius.com/Artist-song-lyrics', title: 'Song', artist: 'Artist', synced: false, duration: null },
  ]);
});

test('lyrics search reports unavailable only when every source fails', async () => {
  const failing = async () => { throw new Error('offline'); };
  const response = capture();
  await handleLyricsSearch([JSON.stringify({ query: 'Song' })], response, failing);
  equal(response.status, 502);

  const partial = capture();
  await handleLyricsSearch([JSON.stringify({ query: 'Song' })], partial, async (url) => {
    if (url.includes('lrclib')) return jsonResponse([]);
    throw new Error('offline');
  });
  equal(partial.status, 200);
  deepStrictEqual(partial.body.results, []);
});

test('lyrics fetch returns the picked LRCLIB record and only accepts valid references', async () => {
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(url);
    return jsonResponse({ syncedLyrics: '[00:01.00] line', plainLyrics: 'line' });
  };
  const response = capture();
  await handleLyricsFetch([JSON.stringify({ source: 'lrclib', ref: '42' })], response, fetchFn);
  equal(response.status, 200);
  deepStrictEqual(response.body, { text: '[00:01.00] line', synced: true });
  equal(calls[0], 'https://lrclib.net/api/get/42');

  for (const payload of [
    { source: 'lrclib', ref: '../42' },
    { source: 'genius', ref: 'https://evil.example/song' },
    { source: 'genius', ref: 'https://user@genius.com/song' },
    { source: 'other', ref: '42' },
  ]) {
    const rejected = capture();
    const before = calls.length;
    await handleLyricsFetch([JSON.stringify(payload)], rejected, fetchFn);
    equal(rejected.status, 400);
    equal(calls.length, before);
  }
});

test('lyrics fetch turns a Genius page into plain lyric text', async () => {
  const html = '<div data-lyrics-container="true">[Verse 1]<br>First line<br>Second line</div>';
  const response = capture();
  await handleLyricsFetch([JSON.stringify({ source: 'genius', ref: 'https://genius.com/Artist-song-lyrics' })], response, async () => ({
    ok: true, text: async () => html,
  }));
  equal(response.status, 200);
  deepStrictEqual(response.body, { text: 'First line\nSecond line', synced: false });
});

test('only lyrics with their own timestamps are treated as timed', () => {
  equal(hasTimestamps('[00:01.00] line one\n[00:04.00] line two'), true);
  equal(hasTimestamps('1\n00:00:01,000 --> 00:00:03,000\nHello'), true);
  equal(hasTimestamps([{ start: 0, end: 1, text: 'Hi' }]), true);
  equal(hasTimestamps('Plain line one\nPlain line two'), false);
  equal(hasTimestamps(''), false);
  equal(hasTimestamps(null), false);
});
