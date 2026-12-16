import { test } from 'node:test';
import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { findSimilarSingers, SINGERS } from '../src/singer-ranges.js';

test('returns singers whose endpoints actually align with the measured range', () => {
  deepStrictEqual(findSimilarSingers(43, 69).map((singer) => singer.name), ['Elvis Presley', 'Josh Groban', 'Leonard Cohen']);
  deepStrictEqual(findSimilarSingers(50, 74).map((singer) => singer.name), ['Bruno Mars', 'Karen Carpenter', 'Kacey Musgraves']);
  equal(findSimilarSingers(41, 67)[0].name, 'Frank Sinatra');
});

test('never forces a match that is far from the measured range', () => {
  deepStrictEqual(findSimilarSingers(36, 50), []); // far below every singer
  deepStrictEqual(findSimilarSingers(55, 62), []); // narrow range no singer matches
  deepStrictEqual(findSimilarSingers(60, 84), []); // soprano-high without a low note to match
  deepStrictEqual(findSimilarSingers(Number.NaN, 70), []);
  deepStrictEqual(findSimilarSingers(70, 60), []);
});

test('every returned singer is within 5 semitones per endpoint and 7 in total', () => {
  for (let low = 36; low <= 65; low += 1) {
    for (let high = low; high <= 88; high += 1) {
      for (const singer of findSimilarSingers(low, high)) {
        ok(Math.abs(singer.low - low) <= 5, `${singer.name} low for ${low}-${high}`);
        ok(Math.abs(singer.high - high) <= 5, `${singer.name} high for ${low}-${high}`);
        ok(singer.distance <= 7, `${singer.name} distance for ${low}-${high}`);
      }
    }
  }
});

test('results are ranked closest first, capped at three, with no duplicate bars', () => {
  const matches = findSimilarSingers(48, 74);
  ok(matches.length <= 3);
  ok(matches.every((singer, index) => index === 0 || matches[index - 1].distance <= singer.distance));
  const bars = matches.map((singer) => `${singer.low}-${singer.high}`);
  equal(new Set(bars).size, bars.length);
});

test('the selection spans low basses to high sopranos', () => {
  ok(Math.min(...SINGERS.map((singer) => singer.low)) <= 41);
  ok(Math.max(...SINGERS.map((singer) => singer.high)) >= 81);
  ok(SINGERS.every((singer) => singer.high - singer.low >= 18 && singer.high - singer.low <= 36));
});
