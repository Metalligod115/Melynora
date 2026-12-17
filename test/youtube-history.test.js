import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { clearYoutubeHistory, readYoutubeHistory, rememberYoutubeVideo } from '../src/youtube-history.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
  };
}

beforeEach(() => {
  globalThis.localStorage = memoryStorage();
});

test('remembers imports newest first, without duplicates, capped at ten', () => {
  for (let i = 0; i < 12; i += 1) {
    rememberYoutubeVideo({ id: `video${i}`, title: `Song ${i}`, channel: 'Channel', duration: 120 + i });
  }
  rememberYoutubeVideo({ id: 'video5', title: 'Song 5 again', channel: 'Channel', duration: 125 });

  const history = readYoutubeHistory();
  assert.equal(history.length, 10);
  assert.equal(history[0].id, 'video5');
  assert.equal(history[0].title, 'Song 5 again');
  assert.equal(new Set(history.map((video) => video.id)).size, 10);
  assert.equal(history.at(-1).id, 'video2');
});

test('stores only the fields the list needs', () => {
  const [entry] = rememberYoutubeVideo({ id: 'abc', title: 'T', channel: 'C', duration: 90, url: 'x', extra: 1 });
  assert.deepEqual(entry, { id: 'abc', title: 'T', channel: 'C', duration: 90 });
});

test('bad or missing stored data reads as empty history', () => {
  globalThis.localStorage.setItem('melynora.youtube-history.v1', '{not json');
  assert.deepEqual(readYoutubeHistory(), []);
  globalThis.localStorage.setItem('melynora.youtube-history.v1', JSON.stringify([{ nope: true }, { id: 'ok', title: 'Fine' }]));
  assert.deepEqual(readYoutubeHistory(), [{ id: 'ok', title: 'Fine' }]);
});

test('clear empties the history', () => {
  rememberYoutubeVideo({ id: 'abc', title: 'T' });
  assert.deepEqual(clearYoutubeHistory(), []);
  assert.deepEqual(readYoutubeHistory(), []);
});

test('unavailable storage degrades to no history instead of throwing', () => {
  globalThis.localStorage = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); },
  };
  assert.deepEqual(readYoutubeHistory(), []);
  assert.equal(rememberYoutubeVideo({ id: 'abc', title: 'T' }).length, 1);
  assert.deepEqual(clearYoutubeHistory(), []);
});
