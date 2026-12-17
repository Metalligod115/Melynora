import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import test, { after, before } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

let deployment;
let assets;

before(async () => {
  deployment = await mkdtemp(join(tmpdir(), 'melynora-server-test-'));
  const outDir = join(deployment, 'dist');
  await build({
    root: fileURLToPath(new URL('../', import.meta.url)),
    logLevel: 'warn',
    build: { outDir, emptyOutDir: false },
  });
  await copyFile(new URL('../server.js', import.meta.url), join(deployment, 'server.mjs'));
  await copyFile(new URL('../youtube-import.js', import.meta.url), join(deployment, 'youtube-import.js'));
  await copyFile(new URL('../youtube-url.js', import.meta.url), join(deployment, 'youtube-url.js'));
  await copyFile(new URL('../psarc-import.js', import.meta.url), join(deployment, 'psarc-import.js'));
  await copyFile(new URL('../psarc-import.py', import.meta.url), join(deployment, 'psarc-import.py'));
  await copyFile(new URL('../vocal-separation.js', import.meta.url), join(deployment, 'vocal-separation.js'));
  await copyFile(new URL('../vocal_separation.py', import.meta.url), join(deployment, 'vocal_separation.py'));
  assets = await readdir(join(outDir, 'assets'));
});

after(async () => {
  if (deployment) await rm(deployment, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

function assetPath(prefix, extension) {
  const name = assets.find((asset) => asset.startsWith(`${prefix}-`) && asset.endsWith(`.${extension}`));
  assert.ok(name, `The Vite build emits ${prefix} as a ${extension} asset`);
  return `/assets/${name}`;
}

async function startServer(t, password, extraEnv = {}) {
  const env = { ...process.env, PORT: '0', ...extraEnv };
  delete env.MELYNORA_TEST_PASSWORD;
  delete env.YTDLP_PATH;
  delete env.PYTHON_PATH;
  if (password !== undefined) env.MELYNORA_TEST_PASSWORD = password;
  if (extraEnv.YTDLP_PATH !== undefined) env.YTDLP_PATH = extraEnv.YTDLP_PATH;
  if (extraEnv.PYTHON_PATH !== undefined) env.PYTHON_PATH = extraEnv.PYTHON_PATH;
  const child = spawn(process.execPath, [join(deployment, 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout });
  t.after(async () => {
    lines.close();
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
  });
  for await (const line of lines) {
    const address = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    if (address) return address;
  }
  throw new Error('The loopback server stopped before listening.');
}

test('serves the Vite build locally', { timeout: 5000 }, async (t) => {
  const address = await startServer(t);
  const page = await fetch(address);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes(assetPath('index', 'js')));
  const styles = assetPath('index', 'css');
  assert.ok(html.includes(styles));
  const css = await fetch(`${address}${styles}`);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /^text\/css\b/);
  const font = assetPath('dm-sans-latin-wght-normal', 'woff2');
  assert.ok((await css.text()).includes(font));
  for (const [url, contentType] of [
    [font, 'font/woff2'],
    [assetPath('melynora', 'svg'), 'image/svg+xml'],
    [assetPath('evening-light', 'svg'), 'image/svg+xml'],
  ]) {
    const asset = await fetch(`${address}${url}`);
    assert.equal(asset.status, 200, url);
    assert.equal(asset.headers.get('content-type'), contentType);
    assert.ok((await asset.arrayBuffer()).byteLength > 0);
  }
  assert.equal((await fetch(address, { method: 'POST', body: 'audio' })).status, 405);
  assert.equal((await fetch(`${address}/package.json`)).status, 404);
  assert.equal((await fetch(`${address}/assets/unknown.js`)).status, 404);
});

test('PSARC import requires POST and rejects invalid archives before invoking Python', { timeout: 5000 }, async (t) => {
  const address = await startServer(t, undefined, { PYTHON_PATH: join(deployment, 'no-such-python') });
  const url = `${address}/api/psarc`;
  const get = await fetch(url);
  assert.equal(get.status, 405);
  assert.equal(get.headers.get('allow'), 'POST');
  const invalid = await fetch(url, { method: 'POST', body: 'invalid archive' });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /valid Rocksmith 2014 PSARC/);
  const archive = Buffer.alloc(32);
  archive.write('PSAR');
  const unavailable = await fetch(url, { method: 'POST', body: archive });
  assert.equal(unavailable.status, 503);
  assert.match((await unavailable.json()).error, /requires Python/);
});

test('the shared tester password protects the page and its browser modules', { timeout: 5000 }, async (t) => {
  const password = 'integration-test-password';
  const address = await startServer(t, password);
  const authorization = (user, value) => ({ Authorization: `Basic ${Buffer.from(`${user}:${value}`).toString('base64')}` });
  const anonymous = await fetch(address);
  assert.equal(anonymous.status, 401);
  assert.equal((await fetch(`${address}/api/youtube`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }) })).status, 401);
  assert.match(anonymous.headers.get('www-authenticate'), /Basic realm="Melynora private test"/);
  assert.equal((await fetch(address, { headers: authorization('tester', 'incorrect') })).status, 401);
  assert.equal((await fetch(address, { headers: authorization('other', password) })).status, 401);
  const headers = authorization('tester', password);
  assert.equal((await fetch(address, { headers })).status, 200);
  for (const prefix of ['index', 'prepare-worker', 'mic-worklet']) {
    const url = `${address}${assetPath(prefix, 'js')}`;
    assert.equal((await fetch(url)).status, 401);
    const response = await fetch(url, { headers, method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/javascript\b/);
  }
});

test('youtube import validates urls and reports a missing yt-dlp clearly', { timeout: 5000 }, async (t) => {
  const address = await startServer(t, undefined, { YTDLP_PATH: join(deployment, 'no-such-yt-dlp') });
  const post = (body) => fetch(`${address}/api/youtube`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  assert.equal((await fetch(`${address}/api/youtube`)).status, 405);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ url: 'https://example.com/watch?v=dQw4w9WgXcQ' })).status, 400);
  assert.equal((await post({ url: 'https://www.youtube.com/watch?v=short' })).status, 400);
  const missing = await post({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1s' });
  assert.equal(missing.status, 503);
  assert.match((await missing.json()).error, /yt-dlp/);
  const bareId = await post({ url: 'dQw4w9WgXcQ' });
  assert.equal(bareId.status, 503);
  const search = (query) => fetch(`${address}/api/youtube/search`, {
    method: 'POST', body: JSON.stringify({ query }),
  });
  assert.equal((await fetch(`${address}/api/youtube/search`)).status, 405);
  assert.equal((await search('   ')).status, 400);
  assert.equal((await search('a'.repeat(201))).status, 400);
  assert.equal((await search('Artist song')).status, 503);
  // YTDLP_PATH points at a missing binary, so warmups fail fast with ENOENT.
  assert.equal((await fetch(`${address}/api/youtube/warmups`)).status, 405);
  const warmups = await fetch(`${address}/api/youtube/warmups`, { method: 'POST' });
  assert.equal(warmups.status, 503);
  assert.match((await warmups.json()).error, /yt-dlp/);
  // Lyrics are searched on request only; these checks stay off the network.
  const lyricsPost = (path, body) => fetch(`${address}/api/lyrics/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  assert.equal((await fetch(`${address}/api/youtube/lyrics`)).status, 404);
  assert.equal((await fetch(`${address}/api/lyrics/search`)).status, 405);
  assert.equal((await lyricsPost('search', { query: '   ' })).status, 400);
  assert.equal((await lyricsPost('search', { query: 'a'.repeat(201) })).status, 400);
  assert.equal((await fetch(`${address}/api/lyrics/fetch`)).status, 405);
  assert.equal((await lyricsPost('fetch', { source: 'lrclib', ref: 'abc' })).status, 400);
  assert.equal((await lyricsPost('fetch', { source: 'genius', ref: 'https://example.com/song' })).status, 400);
});

test('lyrics sync endpoint validates multipart uploads and reports missing python clearly', { timeout: 5000 }, async (t) => {
  const address = await startServer(t, undefined, { PYTHON_PATH: join(deployment, 'no-such-python') });
  assert.equal((await fetch(`${address}/api/lyrics/sync`)).status, 405);
  const emptyForm = new FormData();
  const noAudio = await fetch(`${address}/api/lyrics/sync`, { method: 'POST', body: emptyForm });
  assert.equal(noAudio.status, 400);

  const badJsonForm = new FormData();
  badJsonForm.append('audio', new Blob([new Uint8Array(64)], { type: 'audio/wav' }), 'song.wav');
  badJsonForm.append('lyrics', '{bad');
  assert.equal((await fetch(`${address}/api/lyrics/sync`, { method: 'POST', body: badJsonForm })).status, 400);

  const validForm = new FormData();
  validForm.append('audio', new Blob([new Uint8Array(64)], { type: 'audio/wav' }), 'song.wav');
  const missingPython = await fetch(`${address}/api/lyrics/sync`, { method: 'POST', body: validForm });
  assert.equal(missingPython.status, 503);
  assert.match((await missingPython.json()).error, /python/i);
});
