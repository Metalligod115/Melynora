import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import ffmpeg from 'ffmpeg-static';
import { handleYoutubeImport } from '../youtube-import.js';

async function requestAudio({ format = 'mp3', info = {}, invalid = false } = {}) {
  const request = Readable.from([JSON.stringify({ url: 'https://youtu.be/abcdefghijk?t=2', format })]);
  const response = {
    writeHead(status, headers) { this.status = status; this.headers = headers; },
    end(body) { this.body = body; },
  };
  let directory;
  await handleYoutubeImport(request, response, async (args) => {
    assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=abcdefghijk');
    if (args.includes('--dump-single-json')) return JSON.stringify({ title: 'Test tone', ...info });
    const path = args[args.indexOf('-o') + 1].replace('%(ext)s', 'm4a');
    directory = dirname(path);
    if (invalid) await writeFile(path, 'invalid media');
    else execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', path]);
  });
  if (directory) assert.equal(existsSync(directory), false);
  return response;
}

test('MP3 download converts a local AAC fixture into decodable audio', async () => {
  const { status, headers, body } = await requestAudio();
  assert.equal(status, 200);
  assert.equal(headers['Content-Type'], 'audio/mpeg');
  assert.equal(headers['X-Video-Title'], 'Test%20tone');
  assert.equal(headers['Content-Length'], body.length);
  const pcm = execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'mp3', '-i', 'pipe:0', '-f', 's16le', 'pipe:1'], { input: body });
  assert.ok(pcm.length > 40000);
});

test('MP3 download rejects unsupported formats, live streams and long videos', async () => {
  for (const options of [{ format: 'exe' }, { info: { is_live: true } }, { info: { duration: 901 } }]) {
    assert.equal((await requestAudio(options)).status, 400);
  }
});

test('invalid source media returns a conversion error and cleans up', async () => {
  const result = await requestAudio({ invalid: true });
  assert.equal(result.status, 502);
  assert.match(JSON.parse(result.body).error, /convert/);
});
