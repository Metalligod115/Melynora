import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const port = Number(process.env.PORT ?? 4173);
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript' };
const testPassword = process.env.MELYNORA_TEST_PASSWORD;
if (testPassword === '') throw new Error('MELYNORA_TEST_PASSWORD is set but empty.');
const hash = (bytes) => createHash('sha256').update(bytes).digest();
const testCredentials = testPassword === undefined ? null : hash(`tester:${testPassword}`);
const dist = new URL('./dist/', import.meta.url);

// --- YouTube audio import (server-side, via yt-dlp) ---
// Only videos the user has the rights to use should be imported; YouTube's
// terms restrict downloading, so this is for your own/permitted recordings.
const MAX_IMPORT_SECONDS = 15 * 60; // matches the app's 15-minute audio limit
const MAX_IMPORT_BYTES = 100 * 1024 * 1024; // matches the app's 100 MB limit
const AUDIO_MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', opus: 'audio/ogg', ogg: 'audio/ogg', mp3: 'audio/mpeg' };

export function youtubeVideoId(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(value)) return value;
  let parsed;
  try {
    parsed = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  const host = parsed.hostname.replace(/^www\.|^m\./, '');
  let id = null;
  if (host === 'youtu.be') id = parsed.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
    if (parsed.pathname === '/watch') id = parsed.searchParams.get('v');
    else {
      const match = /^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})/.exec(parsed.pathname);
      id = match?.[1];
    }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

function ytDlpCandidates() {
  // YTDLP_PATH points at a yt-dlp executable (keeps tests/deployment explicit).
  if (process.env.YTDLP_PATH) return [[process.env.YTDLP_PATH]];
  return [['yt-dlp'], ['python', '-m', 'yt_dlp'], ['py', '-m', 'yt_dlp'], ['python3', '-m', 'yt_dlp']];
}

let resolvedYtDlp = null;

function runYtDlp(args, timeoutMs = 5 * 60 * 1000) {
  const candidates = resolvedYtDlp ? [resolvedYtDlp] : ytDlpCandidates();
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const launch = () => {
      const command = candidates[attempt];
      const child = spawn(command[0], [...command.slice(1), ...args], { windowsHide: true });
      const stdout = [];
      const stderr = [];
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill();
        reject(Object.assign(new Error('YouTube import timed out.'), { statusCode: 504 }));
      }, timeoutMs);
      child.stdout.on('data', (chunk) => stdout.push(chunk));
      child.stderr.on('data', (chunk) => { if (stderr.reduce((n, c) => n + c.length, 0) < 64 * 1024) stderr.push(chunk); });
      child.on('error', (error) => {
        clearTimeout(timer);
        if (settled) return;
        if ((error.code === 'ENOENT' || error.code === 'EINVAL') && attempt + 1 < candidates.length && !resolvedYtDlp) {
          attempt += 1;
          launch();
          return;
        }
        settled = true;
        reject(error);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        resolvedYtDlp = command;
        const out = Buffer.concat(stdout).toString('utf8');
        if (code === 0) resolve(out);
        else reject(Object.assign(new Error(Buffer.concat(stderr).toString('utf8').trim()), { statusCode: 502 }));
      });
    };
    launch();
  });
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

async function handleYoutubeImport(request, response) {
  let body = '';
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 8192) {
      sendJson(response, 413, { error: 'That request was too large.' });
      request.destroy();
      return;
    }
  }
  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    sendJson(response, 400, { error: 'Send JSON like {"url": "https://www.youtube.com/watch?v=…"}' });
    return;
  }
  const id = youtubeVideoId(payload?.url);
  if (!id) {
    sendJson(response, 400, { error: 'Paste a YouTube video URL, or an 11-character video ID.' });
    return;
  }
  // Only the canonical URL built from the validated ID reaches yt-dlp.
  const url = `https://www.youtube.com/watch?v=${id}`;
  const dir = await mkdtemp(join(tmpdir(), 'melynora-youtube-'));
  try {
    const info = JSON.parse(await runYtDlp(['--no-playlist', '--no-warnings', '--dump-single-json', url]));
    if (Number.isFinite(info.duration) && info.duration > MAX_IMPORT_SECONDS) {
      const minutes = Math.round(info.duration / 60);
      sendJson(response, 400, { error: `That video is about ${minutes} minutes long. Melynora can load audio up to 15 minutes; trim it first or upload a shorter file.` });
      return;
    }
    await runYtDlp([
      '--no-playlist', '--no-warnings', '--max-filesize', '100M',
      // Audio-only first; fall back to a muxed file (its audio track is what
      // the app plays/decodes) for videos where YouTube only offers those.
      '-f', 'bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best[ext=mp4]/best',
      '-o', join(dir, 'audio.%(ext)s'), url,
    ]);
    const files = (await readdir(dir)).filter((name) => /^audio\.[A-Za-z0-9]+$/.test(name));
    if (!files.length) throw Object.assign(new Error('yt-dlp produced no audio file.'), { statusCode: 502 });
    const bytes = await readFile(join(dir, files[0]));
    if (bytes.length > MAX_IMPORT_BYTES) {
      sendJson(response, 413, { error: 'That audio is over the 100 MB limit. Choose a shorter or lower-quality video.' });
      return;
    }
    const extension = files[0].split('.').at(-1).toLowerCase();
    response.writeHead(200, {
      'Content-Type': AUDIO_MIME[extension] ?? 'application/octet-stream',
      'Content-Length': bytes.length,
      'X-Video-Title': encodeURIComponent(String(info.title || 'YouTube audio').slice(0, 200)),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    response.end(bytes);
  } catch (error) {
    if (response.writableEnded) return;
    if (error.code === 'ENOENT') {
      sendJson(response, 503, { error: 'YouTube import is not available on this server: yt-dlp was not found. Download the latest yt-dlp (https://github.com/yt-dlp/yt-dlp/releases) or pip install -U yt-dlp, or point YTDLP_PATH at a yt-dlp executable, then restart the server.' });
    } else if (error.statusCode === 400 || error.statusCode === 413 || error.statusCode === 504) {
      sendJson(response, error.statusCode, { error: error.message });
    } else {
      sendJson(response, 502, { error: 'Could not download audio for that video. It may be unavailable, age-restricted or region-locked, or yt-dlp may need updating (pip install -U yt-dlp).' });
    }
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

try {
  await access(new URL('index.html', dist));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  console.error('The production build is missing. Run npm run build before starting the server.');
  process.exit(1);
}

const server = createServer(async (request, response) => {
  if (testCredentials) {
    const credentials = /^Basic ([a-z0-9+/]+=*)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!credentials || !timingSafeEqual(hash(Buffer.from(credentials, 'base64')), testCredentials)) {
      response.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Melynora private test", charset="UTF-8"',
        'Cache-Control': 'no-store',
      }).end();
      return;
    }
  }
  const path = request.url?.split('?')[0];
  if (path === '/api/youtube') {
    if (request.method !== 'POST') {
      response.writeHead(405, { Allow: 'POST', 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: 'POST a YouTube URL to /api/youtube.' }));
      return;
    }
    await handleYoutubeImport(request, response);
    return;
  }
  const file = path === '/' ? 'index.html' : /^\/assets\/[A-Za-z0-9_-]+\.(?:js|css)$/.test(path) && path.slice(1);
  if (!['GET', 'HEAD'].includes(request.method)) {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  if (!file) {
    response.writeHead(404).end();
    return;
  }

  const asset = new URL(file, dist);
  try {
    const { size } = await stat(asset);
    response.writeHead(200, {
      'Content-Type': `${types[file.split('.').at(-1)]}; charset=utf-8`,
      'Content-Length': size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    if (request.method === 'HEAD') response.end();
    else createReadStream(asset).on('error', () => response.destroy()).pipe(response);
  } catch (error) {
    response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Melynora is running at http://127.0.0.1:${server.address().port}`);
  if (testCredentials) console.log('Shared tester access is enabled.');
});
